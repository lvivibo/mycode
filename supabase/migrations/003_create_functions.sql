-- ============================================================================
-- FUNCTION: Claim a message from the queue (atomic operation)
-- ============================================================================

CREATE OR REPLACE FUNCTION claim_queue_item()
RETURNS TABLE (
  queue_id UUID,
  message_id UUID,
  conversation_id UUID,
  tenant_id UUID
) AS $$
DECLARE
  lock_id UUID := gen_random_uuid();
  claimed_item RECORD;
BEGIN
  -- Atomically claim the oldest pending item
  UPDATE message_queue
  SET 
    status = 'processing',
    processing_lock_id = lock_id,
    processing_started_at = NOW()
  WHERE id = (
    SELECT id
    FROM message_queue
    WHERE status = 'pending'
    ORDER BY created_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  RETURNING 
    id AS queue_id,
    message_queue.message_id,
    message_queue.conversation_id,
    message_queue.tenant_id
  INTO claimed_item;
  
  IF claimed_item IS NULL THEN
    RETURN;
  END IF;
  
  RETURN QUERY SELECT 
    claimed_item.queue_id,
    claimed_item.message_id,
    claimed_item.conversation_id,
    claimed_item.tenant_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

COMMENT ON FUNCTION claim_queue_item IS 'Atomically claim a pending message from the queue';

-- ============================================================================
-- FUNCTION: Complete a queue item
-- ============================================================================

CREATE OR REPLACE FUNCTION complete_queue_item(
  p_queue_id UUID,
  p_success BOOLEAN DEFAULT true,
  p_error_message TEXT DEFAULT NULL
)
RETURNS VOID AS $$
BEGIN
  IF p_success THEN
    UPDATE message_queue
    SET 
      status = 'completed',
      completed_at = NOW()
    WHERE id = p_queue_id;
  ELSE
    UPDATE message_queue
    SET 
      status = 'failed',
      retry_count = retry_count + 1,
      error_message = p_error_message,
      completed_at = NOW()
    WHERE id = p_queue_id;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

COMMENT ON FUNCTION complete_queue_item IS 'Mark a queue item as completed or failed';

-- ============================================================================
-- FUNCTION: Calculate AI attribution score
-- ============================================================================

CREATE OR REPLACE FUNCTION calculate_ai_attribution(
  p_conversation_id UUID
)
RETURNS FLOAT AS $$
DECLARE
  total_messages INTEGER;
  ai_messages INTEGER;
  avg_confidence FLOAT;
  last_ai_index INTEGER;
  ratio_score FLOAT;
  recency_score FLOAT;
  attribution FLOAT;
BEGIN
  -- Count total and AI messages
  SELECT 
    COUNT(*),
    COUNT(*) FILTER (WHERE is_ai_generated = true)
  INTO total_messages, ai_messages
  FROM messages
  WHERE conversation_id = p_conversation_id;
  
  IF total_messages = 0 OR ai_messages = 0 THEN
    RETURN 0.0;
  END IF;
  
  -- Calculate average AI confidence
  SELECT AVG(ai_confidence)
  INTO avg_confidence
  FROM messages
  WHERE conversation_id = p_conversation_id
    AND is_ai_generated = true;
  
  -- Find position of last AI message
  SELECT COUNT(*)
  INTO last_ai_index
  FROM messages
  WHERE conversation_id = p_conversation_id
    AND created_at <= (
      SELECT MAX(created_at)
      FROM messages
      WHERE conversation_id = p_conversation_id
        AND is_ai_generated = true
    );
  
  -- Calculate component scores
  ratio_score := ai_messages::FLOAT / total_messages::FLOAT;
  recency_score := last_ai_index::FLOAT / total_messages::FLOAT;
  
  -- Weighted attribution score
  attribution := (
    ratio_score * 0.3 +
    COALESCE(avg_confidence, 0) * 0.4 +
    recency_score * 0.3
  );
  
  RETURN LEAST(attribution, 1.0);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

COMMENT ON FUNCTION calculate_ai_attribution IS 'Calculate AI attribution score for a conversation';

-- ============================================================================
-- FUNCTION: Vector similarity search for RAG
-- ============================================================================

CREATE OR REPLACE FUNCTION search_knowledge_base(
  p_tenant_id UUID,
  p_query_embedding vector(1536),
  p_top_k INTEGER DEFAULT 3,
  p_similarity_threshold FLOAT DEFAULT 0.7
)
RETURNS TABLE (
  doc_id UUID,
  doc_type TEXT,
  title TEXT,
  content TEXT,
  similarity FLOAT
) AS $$
BEGIN
  RETURN QUERY
  SELECT 
    id AS doc_id,
    knowledge_documents.doc_type,
    knowledge_documents.title,
    knowledge_documents.content,
    1 - (embedding <=> p_query_embedding) AS similarity
  FROM knowledge_documents
  WHERE 
    tenant_id = p_tenant_id
    AND is_active = true
    AND embedding IS NOT NULL
    AND 1 - (embedding <=> p_query_embedding) >= p_similarity_threshold
  ORDER BY embedding <=> p_query_embedding
  LIMIT p_top_k;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

COMMENT ON FUNCTION search_knowledge_base IS 'Vector similarity search for RAG retrieval';

-- ============================================================================
-- FUNCTION: Tag conversation session on conversion
-- ============================================================================

CREATE OR REPLACE FUNCTION tag_conversation_session()
RETURNS TRIGGER AS $$
DECLARE
  v_session_id UUID;
  v_attribution FLOAT;
BEGIN
  -- Find or create session
  SELECT id INTO v_session_id
  FROM conversation_sessions
  WHERE conversation_id = NEW.conversation_id
    AND session_end IS NULL
  ORDER BY session_start DESC
  LIMIT 1;
  
  IF v_session_id IS NULL THEN
    -- Create new session
    INSERT INTO conversation_sessions (
      tenant_id,
      conversation_id,
      session_start,
      conversion_occurred,
      conversion_type,
      conversion_value
    )
    VALUES (
      NEW.tenant_id,
      NEW.conversation_id,
      NOW() - INTERVAL '1 hour', -- Assume session started 1 hour ago
      true,
      'trial_booking', -- Default type
      100.00 -- Default value
    )
    RETURNING id INTO v_session_id;
  ELSE
    -- Update existing session
    UPDATE conversation_sessions
    SET 
      conversion_occurred = true,
      conversion_type = 'trial_booking',
      conversion_value = 100.00,
      session_end = NOW()
    WHERE id = v_session_id;
  END IF;
  
  -- Calculate attribution
  v_attribution := calculate_ai_attribution(NEW.conversation_id);
  
  -- Update session with attribution
  UPDATE conversation_sessions
  SET attribution_score = v_attribution
  WHERE id = v_session_id;
  
  -- Update AI feedback records
  UPDATE ai_feedback
  SET 
    session_id = v_session_id,
    conversion_occurred = true,
    attribution_score = v_attribution,
    conversion_value = 100.00
  WHERE conversation_id = NEW.conversation_id
    AND session_id IS NULL;
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================================
-- FUNCTION: Update conversation last_message_at
-- ============================================================================

CREATE OR REPLACE FUNCTION update_conversation_last_message()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE conversations
  SET last_message_at = NEW.created_at
  WHERE id = NEW.conversation_id;
  
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply trigger
CREATE TRIGGER update_last_message_trigger
  AFTER INSERT ON messages
  FOR EACH ROW
  EXECUTE FUNCTION update_conversation_last_message();

-- ============================================================================
-- FUNCTION: Get training data for fine-tuning
-- ============================================================================

CREATE OR REPLACE FUNCTION get_training_data(
  p_tenant_id UUID,
  p_min_attribution FLOAT DEFAULT 0.5,
  p_limit INTEGER DEFAULT 1000
)
RETURNS TABLE (
  user_message TEXT,
  ai_response TEXT,
  retrieved_context TEXT,
  conversion_value DECIMAL,
  attribution_score FLOAT,
  weight FLOAT
) AS $$
BEGIN
  RETURN QUERY
  SELECT 
    af.user_message,
    af.ai_response,
    STRING_AGG(kd.content, E'\n\n---\n\n') AS retrieved_context,
    af.conversion_value,
    af.attribution_score,
    (af.attribution_score * COALESCE(af.conversion_value, 0) / 100.0) AS weight
  FROM ai_feedback af
  LEFT JOIN LATERAL (
    SELECT content
    FROM knowledge_documents
    WHERE id = ANY(af.retrieved_docs)
  ) kd ON true
  WHERE 
    af.tenant_id = p_tenant_id
    AND af.conversion_occurred = true
    AND af.attribution_score >= p_min_attribution
    AND af.processed_for_training = false
  GROUP BY 
    af.id,
    af.user_message,
    af.ai_response,
    af.conversion_value,
    af.attribution_score
  ORDER BY weight DESC
  LIMIT p_limit;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

COMMENT ON FUNCTION get_training_data IS 'Get high-quality training data for model fine-tuning';

-- ============================================================================
-- FUNCTION: Mark feedback as processed
-- ============================================================================

CREATE OR REPLACE FUNCTION mark_feedback_processed(
  p_tenant_id UUID,
  p_feedback_ids UUID[]
)
RETURNS VOID AS $$
BEGIN
  UPDATE ai_feedback
  SET 
    processed_for_training = true,
    processed_at = NOW()
  WHERE 
    tenant_id = p_tenant_id
    AND id = ANY(p_feedback_ids);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

COMMENT ON FUNCTION mark_feedback_processed IS 'Mark feedback records as processed for training';

