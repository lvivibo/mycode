-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";

-- ============================================================================
-- TENANTS TABLE
-- ============================================================================
CREATE TABLE tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  subdomain TEXT UNIQUE NOT NULL,
  settings JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  is_active BOOLEAN DEFAULT true,
  
  CONSTRAINT subdomain_format CHECK (subdomain ~ '^[a-z0-9-]+$')
);

COMMENT ON TABLE tenants IS 'Multi-tenant swim school branches';

-- ============================================================================
-- PROFILES TABLE
-- ============================================================================
CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'agent')),
  permissions JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  
  UNIQUE(tenant_id, email)
);

COMMENT ON TABLE profiles IS 'User profiles with tenant association';

-- ============================================================================
-- CONVERSATIONS TABLE
-- ============================================================================
CREATE TABLE conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  parent_phone TEXT NOT NULL,
  parent_name TEXT,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'closed', 'archived')),
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  last_message_at TIMESTAMPTZ DEFAULT NOW(),
  
  UNIQUE(tenant_id, parent_phone)
);

COMMENT ON TABLE conversations IS 'WhatsApp conversations with parents';

CREATE INDEX idx_conversations_tenant_status ON conversations(tenant_id, status);
CREATE INDEX idx_conversations_last_message ON conversations(last_message_at DESC);

-- ============================================================================
-- MESSAGES TABLE
-- ============================================================================
CREATE TABLE messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  content TEXT NOT NULL,
  is_ai_generated BOOLEAN DEFAULT false,
  ai_confidence FLOAT CHECK (ai_confidence >= 0 AND ai_confidence <= 1),
  wati_message_id TEXT UNIQUE,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  
  CONSTRAINT ai_confidence_required CHECK (
    (is_ai_generated = false) OR 
    (is_ai_generated = true AND ai_confidence IS NOT NULL)
  )
);

COMMENT ON TABLE messages IS 'Individual messages in conversations';

CREATE INDEX idx_messages_conversation ON messages(conversation_id, created_at DESC);
CREATE INDEX idx_messages_tenant ON messages(tenant_id, created_at DESC);
CREATE INDEX idx_messages_wati ON messages(wati_message_id) WHERE wati_message_id IS NOT NULL;
CREATE INDEX idx_messages_ai ON messages(is_ai_generated, ai_confidence) WHERE is_ai_generated = true;

-- ============================================================================
-- KNOWLEDGE DOCUMENTS TABLE
-- ============================================================================
CREATE TABLE knowledge_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('faq', 'sop', 'promotion', 'policy')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  embedding vector(1536), -- OpenAI ada-002 dimensions
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  is_active BOOLEAN DEFAULT true
);

COMMENT ON TABLE knowledge_documents IS 'Knowledge base with vector embeddings for RAG';

CREATE INDEX idx_knowledge_tenant_type ON knowledge_documents(tenant_id, doc_type) WHERE is_active = true;

-- ============================================================================
-- MESSAGE QUEUE TABLE
-- ============================================================================
CREATE TABLE message_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  retry_count INTEGER DEFAULT 0,
  processing_lock_id UUID,
  processing_started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  error_message TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  
  CONSTRAINT max_retries CHECK (retry_count <= 5)
);

COMMENT ON TABLE message_queue IS 'Queue for asynchronous message processing';

CREATE INDEX idx_queue_status ON message_queue(status, created_at) WHERE status IN ('pending', 'processing');
CREATE INDEX idx_queue_processing_lock ON message_queue(processing_lock_id) WHERE processing_lock_id IS NOT NULL;

-- ============================================================================
-- CONVERSATION SESSIONS TABLE
-- ============================================================================
CREATE TABLE conversation_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  session_start TIMESTAMPTZ NOT NULL,
  session_end TIMESTAMPTZ,
  conversion_occurred BOOLEAN DEFAULT false,
  conversion_type TEXT CHECK (conversion_type IN ('trial_booking', 'payment', 'enrollment')),
  conversion_value DECIMAL(10,2),
  attribution_score FLOAT CHECK (attribution_score >= 0 AND attribution_score <= 1),
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

COMMENT ON TABLE conversation_sessions IS 'Conversation sessions for conversion tracking';

CREATE INDEX idx_sessions_tenant ON conversation_sessions(tenant_id, session_start DESC);
CREATE INDEX idx_sessions_conversion ON conversation_sessions(conversion_occurred, attribution_score) 
  WHERE conversion_occurred = true;

-- ============================================================================
-- AI FEEDBACK TABLE
-- ============================================================================
CREATE TABLE ai_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  session_id UUID REFERENCES conversation_sessions(id) ON DELETE SET NULL,
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_message TEXT NOT NULL,
  ai_response TEXT NOT NULL,
  retrieved_docs UUID[] DEFAULT ARRAY[]::UUID[],
  ai_confidence FLOAT NOT NULL,
  conversion_occurred BOOLEAN DEFAULT false,
  conversion_value DECIMAL(10,2),
  attribution_score FLOAT,
  feedback_score INTEGER CHECK (feedback_score >= 1 AND feedback_score <= 5),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  processed_for_training BOOLEAN DEFAULT false,
  processed_at TIMESTAMPTZ
);

COMMENT ON TABLE ai_feedback IS 'Feedback data for AI model improvement';

CREATE INDEX idx_feedback_tenant ON ai_feedback(tenant_id, created_at DESC);
CREATE INDEX idx_feedback_training ON ai_feedback(processed_for_training, conversion_occurred) 
  WHERE processed_for_training = false;
CREATE INDEX idx_feedback_conversion ON ai_feedback(conversion_occurred, attribution_score) 
  WHERE conversion_occurred = true;

-- ============================================================================
-- SYSTEM METRICS TABLE
-- ============================================================================
CREATE TABLE system_metrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  metric_type TEXT NOT NULL,
  metric_name TEXT NOT NULL,
  metric_value DECIMAL(10,4) NOT NULL,
  dimensions JSONB DEFAULT '{}'::jsonb,
  timestamp TIMESTAMPTZ DEFAULT NOW(),
  
  CONSTRAINT valid_metric_type CHECK (
    metric_type IN ('latency', 'rag_hit_ratio', 'delivery_rate', 'conversion_rate', 'ai_confidence')
  )
);

COMMENT ON TABLE system_metrics IS 'System performance metrics';

CREATE INDEX idx_metrics_tenant_type ON system_metrics(tenant_id, metric_type, timestamp DESC);
CREATE INDEX idx_metrics_timestamp ON system_metrics(timestamp DESC);

-- ============================================================================
-- UPDATED_AT TRIGGER FUNCTION
-- ============================================================================
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply triggers
CREATE TRIGGER update_tenants_updated_at BEFORE UPDATE ON tenants
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_profiles_updated_at BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_conversations_updated_at BEFORE UPDATE ON conversations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_knowledge_updated_at BEFORE UPDATE ON knowledge_documents
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

