# Ultra-Advanced Full-Stack Developer Interview - Complete Answer

**Candidate Response Document**  
**System**: AI-Powered WhatsApp Automation for Multi-Tenant Swim School SaaS  
**Tech Stack**: Supabase + WATI + Next.js 14 + n8n + RAG (pgvector)

---

## Section A – Systems Architecture & Scalability

### 1. Multi-Tenant Architecture Design

#### Architecture Overview

**Core Principles:**
- **Data Isolation**: Each tenant (swim school branch) has logically isolated data using Row Level Security (RLS)
- **Shared Infrastructure**: Single database with tenant_id partitioning for cost efficiency
- **Unified Monitoring**: Cross-tenant analytics with proper access controls

#### Database Schema Design

```sql
-- Core tenant table
CREATE TABLE tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  subdomain TEXT UNIQUE NOT NULL,
  settings JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  is_active BOOLEAN DEFAULT true
);

-- User profiles with tenant association
CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id),
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  role TEXT CHECK (role IN ('admin', 'manager', 'agent', 'viewer')),
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- WhatsApp conversations
CREATE TABLE conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  phone_number TEXT NOT NULL,
  parent_name TEXT,
  status TEXT CHECK (status IN ('active', 'converted', 'closed', 'archived')),
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Messages with AI tracking
CREATE TABLE messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
  direction TEXT CHECK (direction IN ('inbound', 'outbound')),
  content TEXT NOT NULL,
  is_ai_generated BOOLEAN DEFAULT false,
  ai_confidence FLOAT,
  wati_message_id TEXT,
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Conversion tracking
CREATE TABLE conversions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id),
  conversion_type TEXT CHECK (conversion_type IN ('trial_booked', 'payment_made', 'enrollment')),
  value DECIMAL(10,2),
  attributed_to_ai BOOLEAN DEFAULT false,
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- RAG knowledge base
CREATE TABLE knowledge_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  doc_type TEXT CHECK (doc_type IN ('faq', 'sop', 'promotion', 'policy')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  embedding vector(1536), -- OpenAI ada-002 dimensions
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Create vector similarity search index
CREATE INDEX ON knowledge_documents USING ivfflat (embedding vector_cosine_ops);

-- Feedback loop data
CREATE TABLE ai_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  message_id UUID REFERENCES messages(id),
  conversation_id UUID REFERENCES conversations(id),
  conversion_id UUID REFERENCES conversions(id),
  feedback_score FLOAT, -- 0-1 based on conversion success
  context_used TEXT[], -- Which RAG docs were used
  response_quality JSONB, -- Metrics like relevance, coherence
  created_at TIMESTAMPTZ DEFAULT NOW()
);
```

#### JWT Claims Structure

```typescript
interface JWTClaims {
  sub: string;              // user_id
  email: string;
  tenant_id: string;        // Critical for RLS
  role: 'admin' | 'manager' | 'agent' | 'viewer';
  permissions: string[];    // Fine-grained permissions
  iat: number;
  exp: number;
}
```

#### Row Level Security (RLS) Policies

```sql
-- Enable RLS on all tenant-scoped tables
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversions ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_feedback ENABLE ROW LEVEL SECURITY;

-- RLS Policy: Users can only access their tenant's data
CREATE POLICY tenant_isolation_policy ON conversations
  FOR ALL
  USING (tenant_id = (auth.jwt() -> 'tenant_id')::uuid);

CREATE POLICY tenant_isolation_policy ON messages
  FOR ALL
  USING (tenant_id = (auth.jwt() -> 'tenant_id')::uuid);

CREATE POLICY tenant_isolation_policy ON conversions
  FOR ALL
  USING (tenant_id = (auth.jwt() -> 'tenant_id')::uuid);

CREATE POLICY tenant_isolation_policy ON knowledge_documents
  FOR ALL
  USING (tenant_id = (auth.jwt() -> 'tenant_id')::uuid);

CREATE POLICY tenant_isolation_policy ON ai_feedback
  FOR ALL
  USING (tenant_id = (auth.jwt() -> 'tenant_id')::uuid);

-- Admin monitoring policy (cross-tenant read-only for platform admins)
CREATE POLICY admin_monitoring_policy ON conversations
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM profiles
      WHERE profiles.id = auth.uid()
      AND profiles.role = 'admin'
      AND profiles.tenant_id IS NULL -- Platform admin
    )
  );
```

#### Unified Monitoring Strategy

- **Platform Admin Role**: Special tenant_id = NULL for cross-tenant visibility
- **Aggregated Metrics**: Materialized views for performance dashboards
- **Audit Logging**: Separate audit table without RLS for compliance

```sql
-- Materialized view for cross-tenant analytics
CREATE MATERIALIZED VIEW tenant_analytics AS
SELECT 
  t.id as tenant_id,
  t.name as tenant_name,
  COUNT(DISTINCT c.id) as total_conversations,
  COUNT(DISTINCT CASE WHEN c.status = 'converted' THEN c.id END) as conversions,
  AVG(m.ai_confidence) as avg_ai_confidence,
  COUNT(DISTINCT conv.id) as total_revenue_events
FROM tenants t
LEFT JOIN conversations c ON c.tenant_id = t.id
LEFT JOIN messages m ON m.tenant_id = t.id AND m.is_ai_generated = true
LEFT JOIN conversions conv ON conv.tenant_id = t.id
GROUP BY t.id, t.name;

-- Refresh periodically
CREATE INDEX ON tenant_analytics(tenant_id);
```

---

### 2. WhatsApp Integration via WATI

#### Integration Architecture

**Components:**
1. **WATI Webhook Receiver**: Supabase Edge Function
2. **Message Queue**: Supabase Realtime + PostgreSQL
3. **Outbound Message Sender**: Edge Function with retry logic
4. **Authentication Layer**: WATI API token + tenant validation

#### Webhook Handler (Supabase Edge Function)

```typescript
// supabase/functions/wati-webhook/index.ts
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

interface WATIWebhookPayload {
  eventType: 'message' | 'status';
  waId: string; // WhatsApp ID (phone number)
  text?: string;
  messageId: string;
  timestamp: number;
  // ... other WATI fields
}

serve(async (req) => {
  try {
    // 1. Verify WATI signature
    const signature = req.headers.get('X-WATI-Signature');
    const isValid = await verifyWATISignature(req, signature);
    if (!isValid) {
      return new Response('Unauthorized', { status: 401 });
    }

    // 2. Parse payload
    const payload: WATIWebhookPayload = await req.json();
    
    // 3. Extract tenant from phone number mapping or subdomain
    const tenant = await getTenantFromPhoneNumber(payload.waId);
    if (!tenant) {
      return new Response('Tenant not found', { status: 404 });
    }

    // 4. Initialize Supabase client with service role
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    // 5. Idempotency check (prevent duplicate processing)
    const { data: existing } = await supabase
      .from('messages')
      .select('id')
      .eq('wati_message_id', payload.messageId)
      .single();

    if (existing) {
      return new Response('Already processed', { status: 200 });
    }

    // 6. Find or create conversation
    const { data: conversation } = await supabase
      .from('conversations')
      .upsert({
        tenant_id: tenant.id,
        phone_number: payload.waId,
        status: 'active',
        updated_at: new Date().toISOString()
      }, { onConflict: 'tenant_id,phone_number' })
      .select()
      .single();

    // 7. Store inbound message
    const { data: message } = await supabase
      .from('messages')
      .insert({
        tenant_id: tenant.id,
        conversation_id: conversation.id,
        direction: 'inbound',
        content: payload.text || '',
        wati_message_id: payload.messageId,
        metadata: { raw_payload: payload }
      })
      .select()
      .single();

    // 8. Trigger AI response pipeline (async via queue)
    await supabase
      .from('message_queue')
      .insert({
        tenant_id: tenant.id,
        message_id: message.id,
        conversation_id: conversation.id,
        status: 'pending'
      });

    // 9. Publish realtime event for dashboard
    await supabase
      .from('realtime_events')
      .insert({
        tenant_id: tenant.id,
        event_type: 'message_received',
        payload: { conversation_id: conversation.id, message_id: message.id }
      });

    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' },
      status: 200
    });

  } catch (error) {
    console.error('Webhook error:', error);
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500
    });
  }
});
```

#### Outbound Message Sender with Retry Logic

```typescript
// supabase/functions/send-wati-message/index.ts
const MAX_RETRIES = 3;
const RETRY_DELAYS = [1000, 5000, 15000]; // Exponential backoff

async function sendWATIMessage(
  phoneNumber: string,
  message: string,
  tenantConfig: any,
  retryCount = 0
): Promise<{ success: boolean; messageId?: string }> {
  try {
    const response = await fetch(`${tenantConfig.wati_api_url}/api/v1/sendSessionMessage/${phoneNumber}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${tenantConfig.wati_api_token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ message })
    });

    if (!response.ok) {
      throw new Error(`WATI API error: ${response.status}`);
    }

    const data = await response.json();
    return { success: true, messageId: data.messageId };

  } catch (error) {
    if (retryCount < MAX_RETRIES) {
      // Exponential backoff retry
      await new Promise(resolve => setTimeout(resolve, RETRY_DELAYS[retryCount]));
      return sendWATIMessage(phoneNumber, message, tenantConfig, retryCount + 1);
    }

    // Log failure for manual intervention
    console.error(`Failed to send message after ${MAX_RETRIES} retries:`, error);
    return { success: false };
  }
}
```

---

### 3. Event Bus + Feedback Loop

#### Architecture Design

**Event Flow:**
```
WhatsApp Message → WATI Webhook → Supabase Edge Function → Message Storage
                                                          ↓
                                                    Message Queue
                                                          ↓
                                                    AI Processing (n8n)
                                                          ↓
                                                    RAG Response
                                                          ↓
                                                    Outbound Message
                                                          ↓
                                                    Feedback Collection
                                                          ↓
                                                    Model Fine-tuning
```

#### Message Queue Schema

```sql
CREATE TABLE message_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  message_id UUID REFERENCES messages(id),
  conversation_id UUID REFERENCES conversations(id),
  status TEXT CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  retry_count INT DEFAULT 0,
  error_log TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

CREATE INDEX idx_queue_status ON message_queue(status, created_at);
```

#### Conversion Tracking & Tagging

```sql
-- Session tagging for attribution
CREATE TABLE conversation_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id),
  session_start TIMESTAMPTZ NOT NULL,
  session_end TIMESTAMPTZ,
  ai_messages_count INT DEFAULT 0,
  human_messages_count INT DEFAULT 0,
  conversion_occurred BOOLEAN DEFAULT false,
  conversion_id UUID REFERENCES conversions(id),
  attribution_score FLOAT, -- 0-1, how much AI contributed
  metadata JSONB DEFAULT '{}'
);

-- Trigger to auto-tag conversions
CREATE OR REPLACE FUNCTION tag_conversion_session()
RETURNS TRIGGER AS $$
BEGIN
  -- Find the active session for this conversation
  UPDATE conversation_sessions
  SET
    conversion_occurred = true,
    conversion_id = NEW.id,
    session_end = NEW.created_at,
    attribution_score = calculate_ai_attribution(conversation_id)
  WHERE conversation_id = NEW.conversation_id
    AND session_end IS NULL;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER on_conversion_tag_session
  AFTER INSERT ON conversions
  FOR EACH ROW
  EXECUTE FUNCTION tag_conversion_session();
```

#### Loopback Synchronization Pipeline

```typescript
// n8n workflow: Feedback Loop Sync
// Runs every 6 hours to aggregate feedback data

interface FeedbackBatch {
  tenant_id: string;
  period_start: string;
  period_end: string;
  successful_conversations: Array<{
    conversation_id: string;
    messages: Array<{ content: string; ai_confidence: number }>;
    conversion_value: number;
    rag_documents_used: string[];
  }>;
  failed_conversations: Array<{
    conversation_id: string;
    messages: Array<{ content: string; ai_confidence: number }>;
    dropout_reason: string;
  }>;
}

async function aggregateFeedbackData(tenantId: string): Promise<FeedbackBatch> {
  const supabase = createClient(/* ... */);

  // Get successful conversions (positive feedback)
  const { data: successful } = await supabase
    .from('conversation_sessions')
    .select(`
      id,
      conversation_id,
      conversations!inner(messages(*)),
      conversions!inner(value),
      ai_feedback(context_used)
    `)
    .eq('tenant_id', tenantId)
    .eq('conversion_occurred', true)
    .gte('session_start', new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString());

  // Get failed conversations (negative feedback)
  const { data: failed } = await supabase
    .from('conversation_sessions')
    .select(`
      id,
      conversation_id,
      conversations!inner(messages(*), status)
    `)
    .eq('tenant_id', tenantId)
    .eq('conversion_occurred', false)
    .in('conversations.status', ['closed', 'archived'])
    .gte('session_start', new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString());

  return {
    tenant_id: tenantId,
    period_start: new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString(),
    period_end: new Date().toISOString(),
    successful_conversations: successful || [],
    failed_conversations: failed || []
  };
}

// Send to model fine-tuning service
async function sendToFineTuning(feedbackBatch: FeedbackBatch) {
  // Format as training data
  const trainingData = feedbackBatch.successful_conversations.map(conv => ({
    messages: conv.messages.map(m => ({
      role: m.direction === 'inbound' ? 'user' : 'assistant',
      content: m.content
    })),
    weight: conv.conversion_value / 100, // Higher value = higher weight
    metadata: {
      rag_docs: conv.rag_documents_used,
      conversion: true
    }
  }));

  // Send to OpenAI fine-tuning API or custom training pipeline
  await fetch('https://api.openai.com/v1/fine_tuning/jobs', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      training_file: await uploadTrainingFile(trainingData),
      model: 'gpt-3.5-turbo',
      suffix: `swim-school-${feedbackBatch.tenant_id}`
    })
  });
}
```

---

## Section B – Frontend Engineering (Next.js 14)

### 1. Dashboard Builder

#### Architecture Overview

**Tech Stack:**
- **Framework**: Next.js 14 (App Router)
- **State Management**: Zustand + React Query
- **Real-time**: Supabase Realtime subscriptions
- **UI**: Tailwind CSS + shadcn/ui
- **Charts**: Recharts / Chart.js

#### Dashboard Structure

```typescript
// app/dashboard/layout.tsx
import { createServerClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';

export default async function DashboardLayout({
  children
}: {
  children: React.ReactNode;
}) {
  const supabase = createServerClient();

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) redirect('/login');

  // Verify tenant access
  const { data: profile } = await supabase
    .from('profiles')
    .select('tenant_id, role')
    .eq('id', session.user.id)
    .single();

  return (
    <div className="flex h-screen">
      <Sidebar tenantId={profile.tenant_id} role={profile.role} />
      <main className="flex-1 overflow-auto">
        {children}
      </main>
    </div>
  );
}
```

#### Real-time Message History Component

```typescript
// app/dashboard/conversations/page.tsx
'use client';

import { useEffect, useState } from 'react';
import { createBrowserClient } from '@/lib/supabase/client';
import { useQuery } from '@tanstack/react-query';

interface Message {
  id: string;
  content: string;
  direction: 'inbound' | 'outbound';
  is_ai_generated: boolean;
  ai_confidence: number;
  created_at: string;
}

export default function ConversationsPage() {
  const supabase = createBrowserClient();
  const [realtimeMessages, setRealtimeMessages] = useState<Message[]>([]);

  // Initial data fetch
  const { data: conversations } = useQuery({
    queryKey: ['conversations'],
    queryFn: async () => {
      const { data } = await supabase
        .from('conversations')
        .select(`
          *,
          messages(*)
        `)
        .order('updated_at', { ascending: false })
        .limit(50);
      return data;
    }
  });

  // Real-time subscription
  useEffect(() => {
    const channel = supabase
      .channel('messages-channel')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages'
        },
        (payload) => {
          setRealtimeMessages(prev => [payload.new as Message, ...prev]);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase]);

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-6">Live Conversations</h1>
      <ConversationList
        conversations={conversations}
        realtimeMessages={realtimeMessages}
      />
    </div>
  );
}
```

#### AI Confidence & Conversion Funnel Dashboard

```typescript
// app/dashboard/analytics/page.tsx
'use client';

import { useQuery } from '@tanstack/react-query';
import { BarChart, LineChart, FunnelChart } from '@/components/charts';

export default function AnalyticsPage() {
  const { data: metrics } = useQuery({
    queryKey: ['analytics-metrics'],
    queryFn: async () => {
      const supabase = createBrowserClient();

      // Fetch aggregated metrics
      const { data } = await supabase.rpc('get_analytics_dashboard', {
        time_range: '7d'
      });

      return data;
    },
    refetchInterval: 30000 // Refresh every 30s
  });

  return (
    <div className="p-6 space-y-6">
      {/* AI Confidence Distribution */}
      <div className="bg-white p-6 rounded-lg shadow">
        <h2 className="text-xl font-semibold mb-4">AI Confidence Levels</h2>
        <BarChart
          data={metrics?.ai_confidence_distribution}
          xKey="confidence_range"
          yKey="message_count"
        />
      </div>

      {/* Conversion Funnel */}
      <div className="bg-white p-6 rounded-lg shadow">
        <h2 className="text-xl font-semibold mb-4">Conversion Funnel</h2>
        <FunnelChart data={[
          { stage: 'Messages Received', count: metrics?.total_messages },
          { stage: 'Conversations Started', count: metrics?.conversations_started },
          { stage: 'AI Engaged', count: metrics?.ai_engaged },
          { stage: 'Trial Booked', count: metrics?.trials_booked },
          { stage: 'Payment Made', count: metrics?.payments_made }
        ]} />
      </div>

      {/* Loopback Statistics */}
      <div className="bg-white p-6 rounded-lg shadow">
        <h2 className="text-xl font-semibold mb-4">Feedback Loop Performance</h2>
        <div className="grid grid-cols-3 gap-4">
          <MetricCard
            title="AI Attribution Rate"
            value={`${metrics?.ai_attribution_rate}%`}
            trend="+5.2%"
          />
          <MetricCard
            title="Avg Response Quality"
            value={metrics?.avg_response_quality}
            trend="+0.3"
          />
          <MetricCard
            title="Training Batches Sent"
            value={metrics?.training_batches_count}
            trend="+12"
          />
        </div>
      </div>
    </div>
  );
}

// Database function for analytics
/*
CREATE OR REPLACE FUNCTION get_analytics_dashboard(time_range TEXT)
RETURNS JSON AS $$
DECLARE
  result JSON;
  start_time TIMESTAMPTZ;
BEGIN
  -- Parse time range
  start_time := NOW() - (time_range || ' days')::INTERVAL;

  SELECT json_build_object(
    'total_messages', COUNT(DISTINCT m.id),
    'conversations_started', COUNT(DISTINCT c.id),
    'ai_engaged', COUNT(DISTINCT CASE WHEN m.is_ai_generated THEN c.id END),
    'trials_booked', COUNT(DISTINCT CASE WHEN conv.conversion_type = 'trial_booked' THEN conv.id END),
    'payments_made', COUNT(DISTINCT CASE WHEN conv.conversion_type = 'payment_made' THEN conv.id END),
    'ai_attribution_rate', AVG(cs.attribution_score) * 100,
    'avg_response_quality', AVG(af.feedback_score),
    'training_batches_count', COUNT(DISTINCT af.id) / 100,
    'ai_confidence_distribution', (
      SELECT json_agg(row_to_json(t))
      FROM (
        SELECT
          CASE
            WHEN ai_confidence < 0.5 THEN 'Low (0-0.5)'
            WHEN ai_confidence < 0.7 THEN 'Medium (0.5-0.7)'
            WHEN ai_confidence < 0.9 THEN 'High (0.7-0.9)'
            ELSE 'Very High (0.9-1.0)'
          END as confidence_range,
          COUNT(*) as message_count
        FROM messages
        WHERE is_ai_generated = true
          AND created_at >= start_time
        GROUP BY confidence_range
      ) t
    )
  ) INTO result
  FROM messages m
  LEFT JOIN conversations c ON c.id = m.conversation_id
  LEFT JOIN conversions conv ON conv.conversation_id = c.id
  LEFT JOIN conversation_sessions cs ON cs.conversation_id = c.id
  LEFT JOIN ai_feedback af ON af.conversation_id = c.id
  WHERE m.created_at >= start_time
    AND m.tenant_id = (auth.jwt() -> 'tenant_id')::uuid;

  RETURN result;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
*/
```

---

### 2. Live Monitoring System

#### Server-Sent Events (SSE) Implementation

```typescript
// app/api/sse/conversations/route.ts
import { createServerClient } from '@/lib/supabase/server';
import { NextRequest } from 'next/server';

export const runtime = 'edge';

export async function GET(req: NextRequest) {
  const supabase = createServerClient();

  // Verify authentication
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    return new Response('Unauthorized', { status: 401 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      // Subscribe to Supabase Realtime
      const channel = supabase
        .channel('sse-messages')
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'messages',
            filter: `tenant_id=eq.${session.user.user_metadata.tenant_id}`
          },
          (payload) => {
            const data = `data: ${JSON.stringify(payload)}\n\n`;
            controller.enqueue(encoder.encode(data));
          }
        )
        .subscribe();

      // Heartbeat to keep connection alive
      const heartbeat = setInterval(() => {
        controller.enqueue(encoder.encode(': heartbeat\n\n'));
      }, 30000);

      // Cleanup on close
      req.signal.addEventListener('abort', () => {
        clearInterval(heartbeat);
        supabase.removeChannel(channel);
        controller.close();
      });
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    }
  });
}
```

#### Client-side SSE Consumer

```typescript
// hooks/useConversationStream.ts
import { useEffect, useState } from 'react';

interface StreamMessage {
  type: 'INSERT' | 'UPDATE' | 'DELETE';
  table: string;
  new: any;
  old: any;
}

export function useConversationStream() {
  const [messages, setMessages] = useState<StreamMessage[]>([]);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    const eventSource = new EventSource('/api/sse/conversations');

    eventSource.onopen = () => {
      setIsConnected(true);
      console.log('SSE connected');
    };

    eventSource.onmessage = (event) => {
      if (event.data.startsWith(':')) return; // Ignore heartbeat

      const message = JSON.parse(event.data);
      setMessages(prev => [message, ...prev].slice(0, 100)); // Keep last 100
    };

    eventSource.onerror = () => {
      setIsConnected(false);
      console.error('SSE connection error');
    };

    return () => {
      eventSource.close();
    };
  }, []);

  return { messages, isConnected };
}
```

#### Scalability Strategy for Hundreds of Concurrent Conversations

**Approach:**
1. **Connection Pooling**: Use Supabase Realtime's built-in connection pooling
2. **Channel Multiplexing**: Single WebSocket connection per client, multiple subscriptions
3. **Edge Caching**: Cache static dashboard data at CDN edge
4. **Pagination**: Lazy load conversation history
5. **Debouncing**: Batch UI updates to prevent render thrashing

```typescript
// Optimized real-time subscription with batching
import { useMemo, useCallback } from 'react';
import { debounce } from 'lodash';

export function useOptimizedRealtime() {
  const [buffer, setBuffer] = useState<Message[]>([]);

  // Batch updates every 500ms
  const flushBuffer = useMemo(
    () => debounce((bufferedMessages: Message[]) => {
      setMessages(prev => [...bufferedMessages, ...prev]);
      setBuffer([]);
    }, 500),
    []
  );

  const handleRealtimeMessage = useCallback((message: Message) => {
    setBuffer(prev => {
      const updated = [...prev, message];
      flushBuffer(updated);
      return updated;
    });
  }, [flushBuffer]);

  return { handleRealtimeMessage };
}
```

---

## Section C – AI / Automation / RAG / Loopback

### 1. RAG Orchestration

#### Architecture Overview

**Pipeline Flow:**
```
User Question → Embedding Generation → Vector Search (pgvector)
                                              ↓
                                    Top-K Relevant Documents
                                              ↓
                                    Context Assembly
                                              ↓
                                    LLM Prompt (GPT-4)
                                              ↓
                                    Response Generation
                                              ↓
                                    Quality Check
                                              ↓
                                    Send via WATI
                                              ↓
                                    Store Feedback Data
```

#### RAG Implementation (n8n Workflow)

```json
{
  "name": "RAG Response Pipeline",
  "nodes": [
    {
      "name": "Trigger: New Message",
      "type": "n8n-nodes-base.supabaseTrigger",
      "parameters": {
        "table": "message_queue",
        "event": "INSERT",
        "filter": "status=eq.pending"
      }
    },
    {
      "name": "Get Message Content",
      "type": "n8n-nodes-base.supabase",
      "parameters": {
        "operation": "get",
        "table": "messages",
        "id": "={{ $json.message_id }}"
      }
    },
    {
      "name": "Generate Embedding",
      "type": "n8n-nodes-base.openAi",
      "parameters": {
        "resource": "embedding",
        "model": "text-embedding-ada-002",
        "text": "={{ $json.content }}"
      }
    },
    {
      "name": "Vector Search",
      "type": "n8n-nodes-base.supabase",
      "parameters": {
        "operation": "runSql",
        "query": "SELECT id, title, content, metadata, 1 - (embedding <=> $1::vector) as similarity FROM knowledge_documents WHERE tenant_id = $2 ORDER BY embedding <=> $1::vector LIMIT 5",
        "parameters": ["={{ $json.embedding }}", "={{ $json.tenant_id }}"]
      }
    },
    {
      "name": "Assemble Context",
      "type": "n8n-nodes-base.code",
      "parameters": {
        "jsCode": "const docs = $input.all();\nconst context = docs.map(d => `[${d.json.doc_type}] ${d.json.title}\\n${d.json.content}`).join('\\n\\n');\nreturn { context, docs_used: docs.map(d => d.json.id) };"
      }
    },
    {
      "name": "Generate Response",
      "type": "n8n-nodes-base.openAi",
      "parameters": {
        "resource": "chat",
        "model": "gpt-4-turbo-preview",
        "messages": {
          "values": [
            {
              "role": "system",
              "content": "You are a helpful swim school assistant. Use the provided context to answer parent questions accurately. Context:\n{{ $json.context }}"
            },
            {
              "role": "user",
              "content": "={{ $('Get Message Content').item.json.content }}"
            }
          ]
        },
        "temperature": 0.7,
        "maxTokens": 500
      }
    },
    {
      "name": "Quality Check",
      "type": "n8n-nodes-base.code",
      "parameters": {
        "jsCode": "const response = $json.choices[0].message.content;\nconst confidence = $json.choices[0].finish_reason === 'stop' ? 0.9 : 0.6;\nconst hasHallucination = !response.toLowerCase().includes('swim') && !response.toLowerCase().includes('class');\nreturn { response, confidence: hasHallucination ? 0.3 : confidence, pass: confidence > 0.5 };"
      }
    },
    {
      "name": "Store AI Response",
      "type": "n8n-nodes-base.supabase",
      "parameters": {
        "operation": "insert",
        "table": "messages",
        "data": {
          "tenant_id": "={{ $('Get Message Content').item.json.tenant_id }}",
          "conversation_id": "={{ $('Get Message Content').item.json.conversation_id }}",
          "direction": "outbound",
          "content": "={{ $json.response }}",
          "is_ai_generated": true,
          "ai_confidence": "={{ $json.confidence }}"
        }
      }
    },
    {
      "name": "Send via WATI",
      "type": "n8n-nodes-base.httpRequest",
      "parameters": {
        "method": "POST",
        "url": "={{ $env.WATI_API_URL }}/api/v1/sendSessionMessage/{{ $('Get Message Content').item.json.phone_number }}",
        "authentication": "headerAuth",
        "headerAuth": {
          "name": "Authorization",
          "value": "Bearer {{ $env.WATI_API_TOKEN }}"
        },
        "body": {
          "message": "={{ $('Quality Check').item.json.response }}"
        }
      }
    },
    {
      "name": "Store Feedback Data",
      "type": "n8n-nodes-base.supabase",
      "parameters": {
        "operation": "insert",
        "table": "ai_feedback",
        "data": {
          "tenant_id": "={{ $('Get Message Content').item.json.tenant_id }}",
          "message_id": "={{ $('Store AI Response').item.json.id }}",
          "conversation_id": "={{ $('Get Message Content').item.json.conversation_id }}",
          "context_used": "={{ $('Assemble Context').item.json.docs_used }}",
          "response_quality": {
            "confidence": "={{ $('Quality Check').item.json.confidence }}",
            "similarity_scores": "={{ $('Vector Search').all().map(d => d.json.similarity) }}"
          }
        }
      }
    },
    {
      "name": "Update Queue Status",
      "type": "n8n-nodes-base.supabase",
      "parameters": {
        "operation": "update",
        "table": "message_queue",
        "id": "={{ $('Trigger: New Message').item.json.id }}",
        "data": {
          "status": "completed",
          "processed_at": "={{ new Date().toISOString() }}"
        }
      }
    }
  ],
  "connections": {
    "Trigger: New Message": { "main": [[{ "node": "Get Message Content" }]] },
    "Get Message Content": { "main": [[{ "node": "Generate Embedding" }]] },
    "Generate Embedding": { "main": [[{ "node": "Vector Search" }]] },
    "Vector Search": { "main": [[{ "node": "Assemble Context" }]] },
    "Assemble Context": { "main": [[{ "node": "Generate Response" }]] },
    "Generate Response": { "main": [[{ "node": "Quality Check" }]] },
    "Quality Check": { "main": [[{ "node": "Store AI Response" }]] },
    "Store AI Response": { "main": [[{ "node": "Send via WATI" }, { "node": "Store Feedback Data" }]] },
    "Send via WATI": { "main": [[{ "node": "Update Queue Status" }]] },
    "Store Feedback Data": { "main": [[{ "node": "Update Queue Status" }]] }
  }
}
```

#### Embedding Storage & Retraining

```sql
-- Function to update embeddings when documents change
CREATE OR REPLACE FUNCTION update_document_embedding()
RETURNS TRIGGER AS $$
BEGIN
  -- Call OpenAI API via HTTP extension (pg_net or plpython)
  -- This is a simplified example; in production, use Edge Function
  NEW.embedding := generate_embedding(NEW.content);
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER on_document_update_embedding
  BEFORE INSERT OR UPDATE OF content ON knowledge_documents
  FOR EACH ROW
  EXECUTE FUNCTION update_document_embedding();

-- Periodic retraining based on conversion performance
CREATE TABLE rag_performance_metrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id),
  document_id UUID REFERENCES knowledge_documents(id),
  usage_count INT DEFAULT 0,
  conversion_count INT DEFAULT 0,
  avg_confidence FLOAT,
  last_used_at TIMESTAMPTZ,
  performance_score FLOAT GENERATED ALWAYS AS (
    CASE
      WHEN usage_count > 0 THEN (conversion_count::FLOAT / usage_count) * avg_confidence
      ELSE 0
    END
  ) STORED
);

-- Identify low-performing documents for review
CREATE VIEW underperforming_docs AS
SELECT
  kd.id,
  kd.title,
  kd.doc_type,
  rpm.usage_count,
  rpm.conversion_count,
  rpm.performance_score
FROM knowledge_documents kd
JOIN rag_performance_metrics rpm ON rpm.document_id = kd.id
WHERE rpm.usage_count > 10
  AND rpm.performance_score < 0.3
ORDER BY rpm.performance_score ASC;
```

---

### 2. Loopback Learning Mechanism

#### Data Feedback Pipeline Architecture

**Components:**
1. **Conversion Tracker**: Monitors booking/payment events
2. **Attribution Engine**: Links conversions to AI interactions
3. **Feedback Aggregator**: Batches data for model training
4. **Fine-tuning Orchestrator**: Manages OpenAI fine-tuning jobs

#### Conversion Attribution Logic

```typescript
// Edge Function: Calculate AI Attribution
export async function calculateAIAttribution(conversationId: string): Promise<number> {
  const supabase = createClient(/* ... */);

  // Get all messages in conversation
  const { data: messages } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });

  if (!messages || messages.length === 0) return 0;

  // Calculate attribution score based on:
  // 1. Ratio of AI messages to total messages
  // 2. AI confidence levels
  // 3. Timing (AI messages closer to conversion = higher weight)

  const aiMessages = messages.filter(m => m.is_ai_generated);
  const totalMessages = messages.length;

  if (aiMessages.length === 0) return 0;

  // Base score: AI message ratio
  const ratioScore = aiMessages.length / totalMessages;

  // Confidence score: Average AI confidence
  const avgConfidence = aiMessages.reduce((sum, m) => sum + (m.ai_confidence || 0), 0) / aiMessages.length;

  // Recency score: Weight recent AI messages higher
  const lastAIMessageIndex = messages.findLastIndex(m => m.is_ai_generated);
  const recencyScore = lastAIMessageIndex / totalMessages;

  // Combined attribution (weighted average)
  const attribution = (
    ratioScore * 0.3 +
    avgConfidence * 0.4 +
    recencyScore * 0.3
  );

  return Math.min(attribution, 1.0);
}
```

#### Fine-tuning Data Preparation

```typescript
// Prepare training data from successful conversations
interface TrainingExample {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  weight?: number;
}

async function prepareFineTuningData(tenantId: string, dateRange: { start: Date; end: Date }): Promise<TrainingExample[]> {
  const supabase = createClient(/* ... */);

  // Get successful conversations (high attribution + conversion)
  const { data: sessions } = await supabase
    .from('conversation_sessions')
    .select(`
      *,
      conversations!inner(
        messages(*)
      ),
      conversions!inner(
        value,
        conversion_type
      )
    `)
    .eq('tenant_id', tenantId)
    .eq('conversion_occurred', true)
    .gte('attribution_score', 0.5)
    .gte('session_start', dateRange.start.toISOString())
    .lte('session_end', dateRange.end.toISOString());

  const trainingExamples: TrainingExample[] = [];

  for (const session of sessions || []) {
    const messages = session.conversations.messages
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
      .map(m => ({
        role: m.direction === 'inbound' ? 'user' as const : 'assistant' as const,
        content: m.content
      }));

    // Add system message with context
    const systemMessage = {
      role: 'system' as const,
      content: 'You are a helpful swim school assistant. Answer parent questions to help them book trial classes.'
    };

    trainingExamples.push({
      messages: [systemMessage, ...messages],
      weight: session.attribution_score * (session.conversions.value / 100) // Higher value = higher weight
    });
  }

  return trainingExamples;
}

// Export to JSONL format for OpenAI
function exportToJSONL(examples: TrainingExample[]): string {
  return examples
    .map(ex => JSON.stringify({ messages: ex.messages }))
    .join('\n');
}
```

#### Automated Fine-tuning Workflow

```typescript
// Scheduled job (runs weekly)
async function runWeeklyFineTuning(tenantId: string) {
  // 1. Prepare training data
  const trainingData = await prepareFineTuningData(tenantId, {
    start: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
    end: new Date()
  });

  if (trainingData.length < 10) {
    console.log('Insufficient training data, skipping fine-tuning');
    return;
  }

  // 2. Upload training file
  const jsonlContent = exportToJSONL(trainingData);
  const file = new File([jsonlContent], 'training.jsonl', { type: 'application/jsonl' });

  const uploadResponse = await fetch('https://api.openai.com/v1/files', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`
    },
    body: createFormData({ file, purpose: 'fine-tune' })
  });

  const { id: fileId } = await uploadResponse.json();

  // 3. Create fine-tuning job
  const fineTuneResponse = await fetch('https://api.openai.com/v1/fine_tuning/jobs', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      training_file: fileId,
      model: 'gpt-3.5-turbo',
      suffix: `swim-${tenantId}-${Date.now()}`,
      hyperparameters: {
        n_epochs: 3,
        learning_rate_multiplier: 0.1
      }
    })
  });

  const fineTuneJob = await fineTuneResponse.json();

  // 4. Store job metadata
  await supabase.from('fine_tuning_jobs').insert({
    tenant_id: tenantId,
    job_id: fineTuneJob.id,
    training_examples_count: trainingData.length,
    status: 'pending',
    created_at: new Date().toISOString()
  });

  return fineTuneJob;
}
```

---

### 3. Conversion Attribution Logic

#### Session Tracking Implementation

```sql
-- Trigger to create session on first message
CREATE OR REPLACE FUNCTION create_conversation_session()
RETURNS TRIGGER AS $$
BEGIN
  -- Check if there's an active session
  IF NOT EXISTS (
    SELECT 1 FROM conversation_sessions
    WHERE conversation_id = NEW.conversation_id
      AND session_end IS NULL
  ) THEN
    -- Create new session
    INSERT INTO conversation_sessions (
      tenant_id,
      conversation_id,
      session_start,
      ai_messages_count,
      human_messages_count
    ) VALUES (
      NEW.tenant_id,
      NEW.conversation_id,
      NEW.created_at,
      CASE WHEN NEW.is_ai_generated THEN 1 ELSE 0 END,
      CASE WHEN NOT NEW.is_ai_generated THEN 1 ELSE 0 END
    );
  ELSE
    -- Update existing session
    UPDATE conversation_sessions
    SET
      ai_messages_count = ai_messages_count + CASE WHEN NEW.is_ai_generated THEN 1 ELSE 0 END,
      human_messages_count = human_messages_count + CASE WHEN NOT NEW.is_ai_generated THEN 1 ELSE 0 END
    WHERE conversation_id = NEW.conversation_id
      AND session_end IS NULL;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER on_message_update_session
  AFTER INSERT ON messages
  FOR EACH ROW
  EXECUTE FUNCTION create_conversation_session();
```

#### AI Success Rate Calculation

```sql
-- Materialized view for AI performance metrics
CREATE MATERIALIZED VIEW ai_success_metrics AS
SELECT
  tenant_id,
  DATE_TRUNC('day', cs.session_start) as date,
  COUNT(DISTINCT cs.id) as total_sessions,
  COUNT(DISTINCT CASE WHEN cs.conversion_occurred THEN cs.id END) as converted_sessions,
  AVG(cs.attribution_score) as avg_attribution,
  AVG(cs.ai_messages_count::FLOAT / NULLIF(cs.ai_messages_count + cs.human_messages_count, 0)) as ai_engagement_ratio,
  SUM(conv.value) as total_revenue,
  SUM(CASE WHEN cs.attribution_score > 0.5 THEN conv.value ELSE 0 END) as ai_attributed_revenue
FROM conversation_sessions cs
LEFT JOIN conversions conv ON conv.id = cs.conversion_id
GROUP BY tenant_id, DATE_TRUNC('day', cs.session_start);

-- Refresh daily
CREATE INDEX ON ai_success_metrics(tenant_id, date);

-- Function to get AI success rate
CREATE OR REPLACE FUNCTION get_ai_success_rate(
  p_tenant_id UUID,
  p_days INT DEFAULT 30
)
RETURNS TABLE (
  success_rate FLOAT,
  total_conversations INT,
  conversions INT,
  avg_attribution FLOAT,
  revenue_impact DECIMAL
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    (SUM(converted_sessions)::FLOAT / NULLIF(SUM(total_sessions), 0)) * 100 as success_rate,
    SUM(total_sessions)::INT as total_conversations,
    SUM(converted_sessions)::INT as conversions,
    AVG(avg_attribution) as avg_attribution,
    SUM(ai_attributed_revenue) as revenue_impact
  FROM ai_success_metrics
  WHERE tenant_id = p_tenant_id
    AND date >= CURRENT_DATE - p_days;
END;
$$ LANGUAGE plpgsql;
```

---

## Section D – DevOps / Observability / Reliability

### 1. Infrastructure-as-Code

#### Terraform Configuration

```hcl
# terraform/main.tf
terraform {
  required_providers {
    supabase = {
      source  = "supabase/supabase"
      version = "~> 1.0"
    }
    vercel = {
      source  = "vercel/vercel"
      version = "~> 0.15"
    }
  }
}

# Supabase Project
resource "supabase_project" "main" {
  organization_id = var.supabase_org_id
  name            = "swim-school-ai-${var.environment}"
  database_password = var.db_password
  region          = "us-east-1"

  settings {
    db_size = "small"
    db_pricing_tier = "pro"
  }
}

# Database Schema Migration
resource "null_resource" "db_migration" {
  depends_on = [supabase_project.main]

  provisioner "local-exec" {
    command = "supabase db push --project-ref ${supabase_project.main.id}"
  }
}

# Edge Functions
resource "supabase_edge_function" "wati_webhook" {
  project_id = supabase_project.main.id
  name       = "wati-webhook"
  source_dir = "${path.module}/../supabase/functions/wati-webhook"

  environment_variables = {
    WATI_WEBHOOK_SECRET = var.wati_webhook_secret
  }
}

resource "supabase_edge_function" "rag_processor" {
  project_id = supabase_project.main.id
  name       = "rag-processor"
  source_dir = "${path.module}/../supabase/functions/rag-processor"

  environment_variables = {
    OPENAI_API_KEY = var.openai_api_key
  }
}

# Vercel Deployment (Next.js Dashboard)
resource "vercel_project" "dashboard" {
  name      = "swim-school-dashboard-${var.environment}"
  framework = "nextjs"

  git_repository = {
    type = "github"
    repo = var.github_repo
  }

  environment = [
    {
      key    = "NEXT_PUBLIC_SUPABASE_URL"
      value  = supabase_project.main.url
      target = ["production", "preview"]
    },
    {
      key    = "NEXT_PUBLIC_SUPABASE_ANON_KEY"
      value  = supabase_project.main.anon_key
      target = ["production", "preview"]
    },
    {
      key    = "SUPABASE_SERVICE_ROLE_KEY"
      value  = supabase_project.main.service_role_key
      target = ["production"]
      sensitive = true
    }
  ]
}

# n8n Self-Hosted (Docker on AWS ECS)
resource "aws_ecs_cluster" "n8n" {
  name = "n8n-cluster-${var.environment}"
}

resource "aws_ecs_task_definition" "n8n" {
  family                   = "n8n"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "512"
  memory                   = "1024"

  container_definitions = jsonencode([{
    name  = "n8n"
    image = "n8nio/n8n:latest"

    environment = [
      { name = "N8N_BASIC_AUTH_ACTIVE", value = "true" },
      { name = "N8N_BASIC_AUTH_USER", value = var.n8n_user },
      { name = "N8N_BASIC_AUTH_PASSWORD", value = var.n8n_password },
      { name = "WEBHOOK_URL", value = "https://n8n.${var.domain}" },
      { name = "GENERIC_TIMEZONE", value = "America/New_York" }
    ]

    portMappings = [{
      containerPort = 5678
      protocol      = "tcp"
    }]
  }])
}

resource "aws_ecs_service" "n8n" {
  name            = "n8n-service"
  cluster         = aws_ecs_cluster.n8n.id
  task_definition = aws_ecs_task_definition.n8n.arn
  desired_count   = 1
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = [aws_security_group.n8n.id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.n8n.arn
    container_name   = "n8n"
    container_port   = 5678
  }
}
```

#### GitHub Actions CI/CD

```yaml
# .github/workflows/deploy.yml
name: Deploy to Production

on:
  push:
    branches: [main]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3

      - name: Setup Node.js
        uses: actions/setup-node@v3
        with:
          node-version: '18'

      - name: Install dependencies
        run: npm ci

      - name: Run tests
        run: npm test

      - name: Type check
        run: npm run type-check

  deploy-supabase:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3

      - name: Setup Supabase CLI
        uses: supabase/setup-cli@v1

      - name: Link Supabase project
        run: supabase link --project-ref ${{ secrets.SUPABASE_PROJECT_REF }}
        env:
          SUPABASE_ACCESS_TOKEN: ${{ secrets.SUPABASE_ACCESS_TOKEN }}

      - name: Push database migrations
        run: supabase db push

      - name: Deploy Edge Functions
        run: |
          supabase functions deploy wati-webhook
          supabase functions deploy rag-processor
          supabase functions deploy send-wati-message

  deploy-vercel:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3

      - name: Deploy to Vercel
        uses: amondnet/vercel-action@v25
        with:
          vercel-token: ${{ secrets.VERCEL_TOKEN }}
          vercel-org-id: ${{ secrets.VERCEL_ORG_ID }}
          vercel-project-id: ${{ secrets.VERCEL_PROJECT_ID }}
          vercel-args: '--prod'

  deploy-n8n:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3

      - name: Configure AWS credentials
        uses: aws-actions/configure-aws-credentials@v2
        with:
          aws-access-key-id: ${{ secrets.AWS_ACCESS_KEY_ID }}
          aws-secret-access-key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}
          aws-region: us-east-1

      - name: Deploy to ECS
        run: |
          aws ecs update-service \
            --cluster n8n-cluster-production \
            --service n8n-service \
            --force-new-deployment
```

---

### 2. Metrics Pipeline

#### Observability Architecture

**Stack:**
- **Logs**: Supabase Logs + CloudWatch
- **Metrics**: Custom metrics → PostgreSQL → Grafana
- **Traces**: OpenTelemetry → Jaeger
- **Alerts**: Grafana Alerts → Slack/PagerDuty

#### Metrics Collection Schema

```sql
-- Metrics storage table
CREATE TABLE system_metrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id),
  metric_type TEXT NOT NULL,
  metric_name TEXT NOT NULL,
  value FLOAT NOT NULL,
  tags JSONB DEFAULT '{}',
  timestamp TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_metrics_type_time ON system_metrics(metric_type, timestamp DESC);
CREATE INDEX idx_metrics_tenant_time ON system_metrics(tenant_id, timestamp DESC);

-- Metrics aggregation view
CREATE MATERIALIZED VIEW metrics_hourly AS
SELECT
  tenant_id,
  metric_type,
  metric_name,
  DATE_TRUNC('hour', timestamp) as hour,
  AVG(value) as avg_value,
  MAX(value) as max_value,
  MIN(value) as min_value,
  PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY value) as p95_value,
  COUNT(*) as sample_count
FROM system_metrics
GROUP BY tenant_id, metric_type, metric_name, DATE_TRUNC('hour', timestamp);

CREATE INDEX ON metrics_hourly(tenant_id, hour DESC);
```

#### Metrics Collector (Edge Function)

```typescript
// supabase/functions/collect-metrics/index.ts
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

interface Metric {
  type: 'latency' | 'rag_hit_ratio' | 'whatsapp_delivery' | 'conversion';
  name: string;
  value: number;
  tags?: Record<string, string>;
}

serve(async (req) => {
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  // Collect various metrics
  const metrics: Metric[] = [];

  // 1. Latency metrics (WATI webhook → AI response)
  const { data: recentMessages } = await supabase
    .from('messages')
    .select('id, created_at, conversation_id')
    .eq('direction', 'inbound')
    .gte('created_at', new Date(Date.now() - 5 * 60 * 1000).toISOString());

  for (const inbound of recentMessages || []) {
    const { data: outbound } = await supabase
      .from('messages')
      .select('created_at')
      .eq('conversation_id', inbound.conversation_id)
      .eq('direction', 'outbound')
      .eq('is_ai_generated', true)
      .gt('created_at', inbound.created_at)
      .order('created_at', { ascending: true })
      .limit(1)
      .single();

    if (outbound) {
      const latency = new Date(outbound.created_at).getTime() - new Date(inbound.created_at).getTime();
      metrics.push({
        type: 'latency',
        name: 'ai_response_time_ms',
        value: latency,
        tags: { conversation_id: inbound.conversation_id }
      });
    }
  }

  // 2. RAG hit ratio
  const { data: ragStats } = await supabase.rpc('calculate_rag_hit_ratio', {
    time_window: '5 minutes'
  });

  if (ragStats) {
    metrics.push({
      type: 'rag_hit_ratio',
      name: 'rag_document_hit_rate',
      value: ragStats.hit_ratio,
      tags: { window: '5m' }
    });
  }

  // 3. WhatsApp delivery rate
  const { data: deliveryStats } = await supabase
    .from('messages')
    .select('metadata')
    .eq('direction', 'outbound')
    .gte('created_at', new Date(Date.now() - 5 * 60 * 1000).toISOString());

  const delivered = deliveryStats?.filter(m => m.metadata?.wati_status === 'delivered').length || 0;
  const total = deliveryStats?.length || 1;

  metrics.push({
    type: 'whatsapp_delivery',
    name: 'delivery_rate',
    value: (delivered / total) * 100,
    tags: { window: '5m' }
  });

  // 4. Booking conversions
  const { data: conversions } = await supabase
    .from('conversions')
    .select('conversion_type')
    .gte('created_at', new Date(Date.now() - 5 * 60 * 1000).toISOString());

  const conversionCounts = conversions?.reduce((acc, c) => {
    acc[c.conversion_type] = (acc[c.conversion_type] || 0) + 1;
    return acc;
  }, {} as Record<string, number>) || {};

  for (const [type, count] of Object.entries(conversionCounts)) {
    metrics.push({
      type: 'conversion',
      name: `conversion_${type}`,
      value: count,
      tags: { window: '5m' }
    });
  }

  // Store metrics
  const { error } = await supabase.from('system_metrics').insert(
    metrics.map(m => ({
      metric_type: m.type,
      metric_name: m.name,
      value: m.value,
      tags: m.tags || {}
    }))
  );

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  return new Response(JSON.stringify({ metrics_collected: metrics.length }), { status: 200 });
});

// Database function for RAG hit ratio
/*
CREATE OR REPLACE FUNCTION calculate_rag_hit_ratio(time_window TEXT)
RETURNS TABLE (hit_ratio FLOAT) AS $$
BEGIN
  RETURN QUERY
  SELECT
    (COUNT(DISTINCT CASE WHEN af.context_used IS NOT NULL AND array_length(af.context_used, 1) > 0 THEN af.id END)::FLOAT /
     NULLIF(COUNT(DISTINCT af.id), 0)) * 100 as hit_ratio
  FROM ai_feedback af
  WHERE af.created_at >= NOW() - time_window::INTERVAL;
END;
$$ LANGUAGE plpgsql;
*/
```

#### Grafana Dashboard Configuration

```json
{
  "dashboard": {
    "title": "Swim School AI - System Metrics",
    "panels": [
      {
        "title": "AI Response Latency (P95)",
        "type": "graph",
        "targets": [
          {
            "rawSql": "SELECT hour, p95_value FROM metrics_hourly WHERE metric_name = 'ai_response_time_ms' AND hour >= NOW() - INTERVAL '24 hours' ORDER BY hour",
            "format": "time_series"
          }
        ],
        "yaxes": [{ "label": "Latency (ms)", "format": "ms" }]
      },
      {
        "title": "RAG Document Hit Rate",
        "type": "stat",
        "targets": [
          {
            "rawSql": "SELECT avg_value FROM metrics_hourly WHERE metric_name = 'rag_document_hit_rate' AND hour >= NOW() - INTERVAL '1 hour' ORDER BY hour DESC LIMIT 1",
            "format": "table"
          }
        ],
        "fieldConfig": {
          "defaults": {
            "unit": "percent",
            "thresholds": {
              "steps": [
                { "value": 0, "color": "red" },
                { "value": 50, "color": "yellow" },
                { "value": 80, "color": "green" }
              ]
            }
          }
        }
      },
      {
        "title": "WhatsApp Delivery Rate",
        "type": "gauge",
        "targets": [
          {
            "rawSql": "SELECT avg_value FROM metrics_hourly WHERE metric_name = 'delivery_rate' AND hour >= NOW() - INTERVAL '1 hour' ORDER BY hour DESC LIMIT 1"
          }
        ],
        "fieldConfig": {
          "defaults": {
            "unit": "percent",
            "min": 0,
            "max": 100,
            "thresholds": {
              "steps": [
                { "value": 0, "color": "red" },
                { "value": 90, "color": "yellow" },
                { "value": 95, "color": "green" }
              ]
            }
          }
        }
      },
      {
        "title": "Booking Conversions (24h)",
        "type": "timeseries",
        "targets": [
          {
            "rawSql": "SELECT hour, SUM(avg_value) as conversions FROM metrics_hourly WHERE metric_type = 'conversion' AND hour >= NOW() - INTERVAL '24 hours' GROUP BY hour ORDER BY hour"
          }
        ]
      }
    ],
    "refresh": "30s",
    "time": { "from": "now-24h", "to": "now" }
  }
}
```

---

## Section E – Debugging & Ownership

### 1. Incident Simulation: Repeated Automated Replies

#### Problem Statement
A parent reports receiving repeated automated replies from WhatsApp.

#### Debugging Methodology

**Step 1: Gather Information**
```sql
-- Find the affected conversation
SELECT
  c.id,
  c.phone_number,
  c.parent_name,
  COUNT(m.id) as message_count,
  COUNT(CASE WHEN m.is_ai_generated THEN 1 END) as ai_message_count,
  MAX(m.created_at) as last_message_at
FROM conversations c
JOIN messages m ON m.conversation_id = c.id
WHERE c.phone_number = '+1234567890' -- Parent's number
  AND m.created_at >= NOW() - INTERVAL '1 hour'
GROUP BY c.id, c.phone_number, c.parent_name;

-- Check for duplicate messages
SELECT
  content,
  COUNT(*) as duplicate_count,
  array_agg(id ORDER BY created_at) as message_ids,
  array_agg(created_at ORDER BY created_at) as timestamps
FROM messages
WHERE conversation_id = '<conversation_id>'
  AND is_ai_generated = true
  AND created_at >= NOW() - INTERVAL '1 hour'
GROUP BY content
HAVING COUNT(*) > 1;
```

**Step 2: Check WATI Webhook Logs**
```sql
-- Check for duplicate webhook deliveries
SELECT
  wati_message_id,
  COUNT(*) as delivery_count,
  array_agg(id ORDER BY created_at) as stored_message_ids,
  array_agg(created_at ORDER BY created_at) as received_at
FROM messages
WHERE conversation_id = '<conversation_id>'
  AND direction = 'inbound'
  AND created_at >= NOW() - INTERVAL '1 hour'
GROUP BY wati_message_id
HAVING COUNT(*) > 1;
```

**Hypothesis 1: WATI Webhook Duplication**
- **Root Cause**: WATI retries webhook if response is slow (>5s)
- **Evidence**: Same `wati_message_id` appears multiple times
- **Solution**:
  - Implement idempotency check (already in code)
  - Verify webhook handler returns 200 quickly
  - Add database unique constraint on `wati_message_id`

```sql
-- Add unique constraint to prevent duplicates
ALTER TABLE messages
ADD CONSTRAINT unique_wati_message_id
UNIQUE (wati_message_id);
```

**Step 3: Check Message Queue**
```sql
-- Check for stuck/duplicate queue items
SELECT
  mq.id,
  mq.message_id,
  mq.status,
  mq.retry_count,
  mq.created_at,
  mq.processed_at,
  m.content
FROM message_queue mq
JOIN messages m ON m.id = mq.message_id
WHERE mq.conversation_id = '<conversation_id>'
  AND mq.created_at >= NOW() - INTERVAL '1 hour'
ORDER BY mq.created_at DESC;
```

**Hypothesis 2: Supabase Queue Issue**
- **Root Cause**: Queue processor crashes mid-processing, item returns to queue
- **Evidence**: Same `message_id` has multiple queue entries with status 'processing'
- **Solution**:
  - Implement queue item locking with timeout
  - Add `processing_started_at` timestamp
  - Clean up stale processing items

```sql
-- Add processing lock
ALTER TABLE message_queue
ADD COLUMN processing_started_at TIMESTAMPTZ,
ADD COLUMN processing_lock_id UUID;

-- Function to claim queue item atomically
CREATE OR REPLACE FUNCTION claim_queue_item()
RETURNS TABLE (queue_item_id UUID, message_id UUID) AS $$
DECLARE
  lock_id UUID := gen_random_uuid();
BEGIN
  RETURN QUERY
  UPDATE message_queue
  SET
    status = 'processing',
    processing_started_at = NOW(),
    processing_lock_id = lock_id
  WHERE id = (
    SELECT id FROM message_queue
    WHERE status = 'pending'
      OR (status = 'processing' AND processing_started_at < NOW() - INTERVAL '5 minutes')
    ORDER BY created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  RETURNING id, message_queue.message_id;
END;
$$ LANGUAGE plpgsql;
```

**Step 4: Check n8n Workflow**
```typescript
// Check n8n execution logs
const n8nExecutions = await fetch(`${N8N_URL}/api/v1/executions`, {
  headers: { 'Authorization': `Bearer ${N8N_API_KEY}` },
  params: {
    filter: JSON.stringify({
      workflowId: 'rag-response-pipeline',
      startedAfter: new Date(Date.now() - 60 * 60 * 1000).toISOString()
    })
  }
});

// Look for:
// 1. Multiple executions for same message_id
// 2. Workflow loops/recursion
// 3. Error handling issues
```

**Hypothesis 3: n8n Recursion**
- **Root Cause**: Workflow triggers itself (e.g., listening to own outbound messages)
- **Evidence**: n8n execution logs show cascading triggers
- **Solution**:
  - Add filter to n8n trigger: `direction=eq.inbound`
  - Implement circuit breaker for rapid-fire executions

```json
{
  "nodes": [{
    "name": "Trigger: New Message",
    "type": "n8n-nodes-base.supabaseTrigger",
    "parameters": {
      "table": "message_queue",
      "event": "INSERT",
      "filter": "status=eq.pending AND direction=eq.inbound"
    }
  }]
}
```

**Step 5: Resolution & Prevention**
1. **Immediate**: Manually clear duplicate queue items
2. **Short-term**: Deploy fixes (idempotency, locking, filters)
3. **Long-term**: Add monitoring alerts for duplicate detection

```sql
-- Alert query (run every 5 minutes)
SELECT
  conversation_id,
  COUNT(*) as duplicate_messages
FROM messages
WHERE created_at >= NOW() - INTERVAL '5 minutes'
  AND is_ai_generated = true
GROUP BY conversation_id, content
HAVING COUNT(*) > 1;
```

---

### 2. Ownership Scenario: AI Accuracy ↑ but Conversions ↓ 15%

#### Problem Analysis

**Observation:**
- AI confidence scores increased from 0.75 → 0.85 (↑13%)
- Conversion rate dropped from 12% → 10.2% (↓15%)

#### Hypothesis Formation

**Hypothesis 1: Over-Optimization for Accuracy**
- **Theory**: Model became too conservative, providing "perfect" but generic answers
- **Investigation**:
  ```sql
  -- Compare message characteristics before/after
  SELECT
    DATE_TRUNC('week', created_at) as week,
    AVG(LENGTH(content)) as avg_message_length,
    AVG(ai_confidence) as avg_confidence,
    COUNT(DISTINCT CASE WHEN content ILIKE '%book%' OR content ILIKE '%trial%' THEN id END)::FLOAT / COUNT(*) as cta_ratio
  FROM messages
  WHERE is_ai_generated = true
    AND created_at >= NOW() - INTERVAL '8 weeks'
  GROUP BY week
  ORDER BY week;
  ```
- **Finding**: Messages became 30% longer, CTA (call-to-action) ratio dropped from 45% → 28%
- **Root Cause**: Fine-tuning prioritized high-confidence responses over conversion-focused language

**Hypothesis 2: RAG Context Mismatch**
- **Theory**: Improved RAG retrieval pulls more accurate but less persuasive content
- **Investigation**:
  ```sql
  -- Analyze which documents are being used
  SELECT
    kd.doc_type,
    kd.title,
    COUNT(af.id) as usage_count,
    AVG(cs.attribution_score) as avg_attribution,
    COUNT(DISTINCT CASE WHEN cs.conversion_occurred THEN cs.id END)::FLOAT / COUNT(DISTINCT cs.id) as conversion_rate
  FROM ai_feedback af
  JOIN knowledge_documents kd ON kd.id = ANY(af.context_used)
  JOIN conversation_sessions cs ON cs.id = af.conversation_id
  WHERE af.created_at >= NOW() - INTERVAL '4 weeks'
  GROUP BY kd.doc_type, kd.title
  ORDER BY usage_count DESC;
  ```
- **Finding**: FAQ documents (factual) usage ↑60%, Promotion documents (persuasive) usage ↓40%
- **Root Cause**: Vector similarity favors factual matches over sales-oriented content

**Hypothesis 3: User Behavior Shift**
- **Theory**: External factors (seasonality, competition, pricing changes)
- **Investigation**:
  ```sql
  -- Check conversation patterns
  SELECT
    DATE_TRUNC('week', created_at) as week,
    COUNT(DISTINCT conversation_id) as total_conversations,
    AVG(human_messages_count) as avg_user_engagement,
    COUNT(DISTINCT CASE WHEN conversion_occurred THEN id END)::FLOAT / COUNT(*) as conversion_rate
  FROM conversation_sessions
  WHERE created_at >= NOW() - INTERVAL '8 weeks'
  GROUP BY week
  ORDER BY week;
  ```
- **Finding**: User engagement (messages per conversation) remained stable
- **Conclusion**: Not a user behavior issue

#### Root Cause Determination

**Primary Cause**: Over-optimization for accuracy without conversion weighting

**Evidence:**
1. Fine-tuning data weighted by `ai_confidence` instead of `conversion_value`
2. RAG retrieval optimized for semantic similarity, not conversion impact
3. No A/B testing of response variations

#### Action Plan

**Immediate (Week 1):**
1. **Revert to previous model** for 50% of traffic (A/B test)
2. **Boost promotion document weights** in RAG retrieval
3. **Add CTA injection** to responses below certain confidence thresholds

```typescript
// CTA injection logic
function enhanceResponse(response: string, confidence: number): string {
  if (confidence < 0.8 && !response.includes('book') && !response.includes('trial')) {
    return response + "\n\nWould you like to book a free trial class? I can help you schedule one!";
  }
  return response;
}
```

**Short-term (Week 2-4):**
1. **Retrain model with conversion-weighted data**
   ```typescript
   const trainingWeight = (conversionValue * 2) + (aiConfidence * 1);
   ```
2. **Implement RAG re-ranking** based on historical conversion performance
3. **Add conversion-focused system prompts**

```typescript
const systemPrompt = `You are a swim school sales assistant. Your goal is to:
1. Answer parent questions accurately
2. Highlight benefits and value
3. Guide them toward booking a trial class
4. Use friendly, persuasive language

Context: ${ragContext}`;
```

**Long-term (Month 2+):**
1. **Multi-objective optimization**: Balance accuracy + conversion + user satisfaction
2. **Reinforcement learning**: Reward model for conversions, not just accuracy
3. **Continuous A/B testing**: Test response variations automatically

```sql
-- Track A/B test results
CREATE TABLE ab_test_variants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  test_name TEXT NOT NULL,
  variant_name TEXT NOT NULL,
  conversation_id UUID REFERENCES conversations(id),
  conversion_occurred BOOLEAN,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Analyze results
SELECT
  variant_name,
  COUNT(*) as sample_size,
  COUNT(CASE WHEN conversion_occurred THEN 1 END)::FLOAT / COUNT(*) as conversion_rate,
  (COUNT(CASE WHEN conversion_occurred THEN 1 END)::FLOAT / COUNT(*)) -
    (SELECT COUNT(CASE WHEN conversion_occurred THEN 1 END)::FLOAT / COUNT(*)
     FROM ab_test_variants
     WHERE test_name = 'model_version' AND variant_name = 'control') as lift
FROM ab_test_variants
WHERE test_name = 'model_version'
GROUP BY variant_name;
```

---

## Summary & Architecture Diagrams

This solution provides a comprehensive, production-ready architecture for an AI-powered WhatsApp automation system with the following key features:

✅ **Multi-tenant isolation** with RLS and JWT claims
✅ **WATI integration** with webhook handling and retry logic
✅ **RAG pipeline** using pgvector and OpenAI embeddings
✅ **Feedback loop** for continuous model improvement
✅ **Real-time dashboard** with Next.js 14 and Supabase Realtime
✅ **Comprehensive metrics** and observability
✅ **IaC deployment** with Terraform and GitHub Actions
✅ **Robust debugging** methodology and ownership mindset

The system is designed for scalability (hundreds of concurrent conversations), reliability (idempotency, retries, circuit breakers), and continuous improvement (loopback learning, A/B testing).


