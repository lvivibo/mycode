import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'
import { crypto } from 'https://deno.land/std@0.168.0/crypto/mod.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-wati-signature',
}

interface WATIWebhookPayload {
  eventType: string
  messageId: string
  conversationId: string
  from: string
  text: string
  timestamp: number
  waId: string
  senderName?: string
}

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    // Initialize Supabase client
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const supabase = createClient(supabaseUrl, supabaseKey)

    // Get WATI webhook secret
    const watiWebhookSecret = Deno.env.get('WATI_WEBHOOK_SECRET')

    // Verify WATI signature (if secret is configured)
    if (watiWebhookSecret) {
      const signature = req.headers.get('X-WATI-Signature')
      const body = await req.text()
      
      if (!signature) {
        console.error('Missing WATI signature')
        return new Response(
          JSON.stringify({ error: 'Missing signature' }),
          { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // Verify signature
      const encoder = new TextEncoder()
      const keyData = encoder.encode(watiWebhookSecret)
      const messageData = encoder.encode(body)
      
      const key = await crypto.subtle.importKey(
        'raw',
        keyData,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      )
      
      const signatureBuffer = await crypto.subtle.sign('HMAC', key, messageData)
      const expectedSignature = Array.from(new Uint8Array(signatureBuffer))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('')

      if (signature !== expectedSignature) {
        console.error('Invalid WATI signature')
        return new Response(
          JSON.stringify({ error: 'Invalid signature' }),
          { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // Parse the already-read body
      var payload: WATIWebhookPayload = JSON.parse(body)
    } else {
      // No signature verification (for testing)
      var payload: WATIWebhookPayload = await req.json()
    }

    console.log('Received WATI webhook:', payload)

    // Only process incoming messages
    if (payload.eventType !== 'message' || !payload.text) {
      return new Response(
        JSON.stringify({ message: 'Event type not supported' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Extract tenant from subdomain or use default
    const host = req.headers.get('host') || ''
    const subdomain = host.split('.')[0]
    
    // Get tenant (for POC, use the first tenant)
    const { data: tenant, error: tenantError } = await supabase
      .from('tenants')
      .select('id')
      .eq('is_active', true)
      .limit(1)
      .single()

    if (tenantError || !tenant) {
      console.error('Tenant not found:', tenantError)
      return new Response(
        JSON.stringify({ error: 'Tenant not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const tenantId = tenant.id

    // Check for duplicate message (idempotency)
    const { data: existingMessage } = await supabase
      .from('messages')
      .select('id')
      .eq('wati_message_id', payload.messageId)
      .single()

    if (existingMessage) {
      console.log('Message already processed:', payload.messageId)
      return new Response(
        JSON.stringify({ message: 'Already processed' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Find or create conversation
    const { data: conversation, error: convError } = await supabase
      .from('conversations')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('parent_phone', payload.from)
      .single()

    let conversationId: string

    if (convError || !conversation) {
      // Create new conversation
      const { data: newConv, error: createError } = await supabase
        .from('conversations')
        .insert({
          tenant_id: tenantId,
          parent_phone: payload.from,
          parent_name: payload.senderName || null,
          status: 'active',
          metadata: { wati_conversation_id: payload.conversationId }
        })
        .select('id')
        .single()

      if (createError || !newConv) {
        console.error('Failed to create conversation:', createError)
        throw createError
      }

      conversationId = newConv.id
    } else {
      conversationId = conversation.id
    }

    // Insert inbound message
    const { data: message, error: messageError } = await supabase
      .from('messages')
      .insert({
        tenant_id: tenantId,
        conversation_id: conversationId,
        direction: 'inbound',
        content: payload.text,
        is_ai_generated: false,
        wati_message_id: payload.messageId,
        metadata: {
          wati_conversation_id: payload.conversationId,
          wa_id: payload.waId,
          timestamp: payload.timestamp
        }
      })
      .select('id')
      .single()

    if (messageError || !message) {
      console.error('Failed to insert message:', messageError)
      throw messageError
    }

    console.log('Message stored:', message.id)

    // Enqueue for AI processing
    const { error: queueError } = await supabase
      .from('message_queue')
      .insert({
        tenant_id: tenantId,
        message_id: message.id,
        conversation_id: conversationId,
        status: 'pending'
      })

    if (queueError) {
      console.error('Failed to enqueue message:', queueError)
      throw queueError
    }

    console.log('Message enqueued for processing')

    // Publish realtime event
    await supabase
      .from('messages')
      .update({ metadata: { ...message.metadata, realtime_published: true } })
      .eq('id', message.id)

    return new Response(
      JSON.stringify({
        success: true,
        message_id: message.id,
        conversation_id: conversationId
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    )

  } catch (error) {
    console.error('Error processing webhook:', error)
    return new Response(
      JSON.stringify({ error: error.message }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    )
  }
})

