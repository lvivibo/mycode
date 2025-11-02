-- ============================================================================
-- VECTOR INDEXES FOR SIMILARITY SEARCH
-- ============================================================================

-- Create IVFFlat index for vector similarity search
-- Lists parameter: sqrt(total_rows) is a good starting point
-- For 10,000 documents: lists = 100
-- For 100,000 documents: lists = 316
-- For 1,000,000 documents: lists = 1000

CREATE INDEX idx_knowledge_embedding_ivfflat ON knowledge_documents
  USING ivfflat (embedding vector_cosine_ops)
  WITH (lists = 100);

COMMENT ON INDEX idx_knowledge_embedding_ivfflat IS 'IVFFlat index for fast vector similarity search';

-- ============================================================================
-- PERFORMANCE INDEXES
-- ============================================================================

-- Composite index for queue processing
CREATE INDEX idx_queue_pending_created ON message_queue(created_at)
  WHERE status = 'pending';

-- Index for finding active conversations
CREATE INDEX idx_conversations_active ON conversations(tenant_id, last_message_at DESC)
  WHERE status = 'active';

-- Index for AI message analytics
CREATE INDEX idx_messages_ai_analytics ON messages(tenant_id, created_at DESC, ai_confidence)
  WHERE is_ai_generated = true;

-- Index for conversion tracking
CREATE INDEX idx_sessions_conversions ON conversation_sessions(tenant_id, created_at DESC)
  WHERE conversion_occurred = true;

-- Index for unprocessed feedback
CREATE INDEX idx_feedback_unprocessed ON ai_feedback(tenant_id, created_at DESC)
  WHERE processed_for_training = false AND conversion_occurred = true;

-- ============================================================================
-- PARTIAL INDEXES FOR COMMON QUERIES
-- ============================================================================

-- Index for high-confidence AI messages
CREATE INDEX idx_messages_high_confidence ON messages(conversation_id, created_at DESC)
  WHERE is_ai_generated = true AND ai_confidence >= 0.8;

-- Index for failed queue items that need retry
CREATE INDEX idx_queue_failed_retry ON message_queue(created_at)
  WHERE status = 'failed' AND retry_count < 5;

-- Index for active knowledge documents by type
CREATE INDEX idx_knowledge_active_faq ON knowledge_documents(tenant_id, created_at DESC)
  WHERE is_active = true AND doc_type = 'faq';

CREATE INDEX idx_knowledge_active_promotion ON knowledge_documents(tenant_id, created_at DESC)
  WHERE is_active = true AND doc_type = 'promotion';

-- ============================================================================
-- JSONB INDEXES FOR METADATA QUERIES
-- ============================================================================

-- GIN index for metadata searches
CREATE INDEX idx_conversations_metadata ON conversations USING gin(metadata);
CREATE INDEX idx_messages_metadata ON messages USING gin(metadata);
CREATE INDEX idx_knowledge_metadata ON knowledge_documents USING gin(metadata);

-- ============================================================================
-- TEXT SEARCH INDEXES
-- ============================================================================

-- Full-text search on knowledge documents
CREATE INDEX idx_knowledge_content_fts ON knowledge_documents
  USING gin(to_tsvector('english', content));

CREATE INDEX idx_knowledge_title_fts ON knowledge_documents
  USING gin(to_tsvector('english', title));

-- Full-text search on messages
CREATE INDEX idx_messages_content_fts ON messages
  USING gin(to_tsvector('english', content));

-- ============================================================================
-- STATISTICS AND MAINTENANCE
-- ============================================================================

-- Analyze tables to update statistics
ANALYZE tenants;
ANALYZE profiles;
ANALYZE conversations;
ANALYZE messages;
ANALYZE knowledge_documents;
ANALYZE message_queue;
ANALYZE conversation_sessions;
ANALYZE ai_feedback;
ANALYZE system_metrics;

-- ============================================================================
-- INDEX USAGE MONITORING VIEW
-- ============================================================================

CREATE OR REPLACE VIEW index_usage_stats AS
SELECT
  schemaname,
  tablename,
  indexname,
  idx_scan as index_scans,
  idx_tup_read as tuples_read,
  idx_tup_fetch as tuples_fetched,
  pg_size_pretty(pg_relation_size(indexrelid)) as index_size
FROM pg_stat_user_indexes
WHERE schemaname = 'public'
ORDER BY idx_scan DESC;

COMMENT ON VIEW index_usage_stats IS 'Monitor index usage for optimization';

-- ============================================================================
-- TABLE SIZE MONITORING VIEW
-- ============================================================================

CREATE OR REPLACE VIEW table_size_stats AS
SELECT
  schemaname,
  tablename,
  pg_size_pretty(pg_total_relation_size(schemaname||'.'||tablename)) as total_size,
  pg_size_pretty(pg_relation_size(schemaname||'.'||tablename)) as table_size,
  pg_size_pretty(pg_total_relation_size(schemaname||'.'||tablename) - pg_relation_size(schemaname||'.'||tablename)) as indexes_size,
  pg_stat_get_live_tuples(schemaname||'.'||tablename::regclass) as row_count
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY pg_total_relation_size(schemaname||'.'||tablename) DESC;

COMMENT ON VIEW table_size_stats IS 'Monitor table and index sizes';

