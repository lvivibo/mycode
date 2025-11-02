-- ============================================================================
-- ENABLE ROW LEVEL SECURITY
-- ============================================================================

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversation_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_metrics ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- HELPER FUNCTION: Get tenant_id from JWT
-- ============================================================================

CREATE OR REPLACE FUNCTION auth.get_tenant_id()
RETURNS UUID AS $$
BEGIN
  RETURN COALESCE(
    (auth.jwt() -> 'app_metadata' ->> 'tenant_id')::UUID,
    (auth.jwt() ->> 'tenant_id')::UUID
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================================
-- HELPER FUNCTION: Check if user is platform admin
-- ============================================================================

CREATE OR REPLACE FUNCTION auth.is_platform_admin()
RETURNS BOOLEAN AS $$
BEGIN
  RETURN COALESCE(
    (auth.jwt() -> 'app_metadata' ->> 'is_platform_admin')::BOOLEAN,
    false
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================================
-- TENANTS POLICIES
-- ============================================================================

-- Users can view their own tenant
CREATE POLICY tenant_select_policy ON tenants
  FOR SELECT
  USING (
    id = auth.get_tenant_id() OR
    auth.is_platform_admin()
  );

-- Only platform admins can insert/update/delete tenants
CREATE POLICY tenant_insert_policy ON tenants
  FOR INSERT
  WITH CHECK (auth.is_platform_admin());

CREATE POLICY tenant_update_policy ON tenants
  FOR UPDATE
  USING (auth.is_platform_admin());

CREATE POLICY tenant_delete_policy ON tenants
  FOR DELETE
  USING (auth.is_platform_admin());

-- ============================================================================
-- PROFILES POLICIES
-- ============================================================================

-- Users can view profiles in their tenant
CREATE POLICY profile_select_policy ON profiles
  FOR SELECT
  USING (
    tenant_id = auth.get_tenant_id() OR
    auth.is_platform_admin() OR
    id = auth.uid()
  );

-- Users can update their own profile
CREATE POLICY profile_update_policy ON profiles
  FOR UPDATE
  USING (id = auth.uid());

-- Admins can insert/delete profiles in their tenant
CREATE POLICY profile_insert_policy ON profiles
  FOR INSERT
  WITH CHECK (
    tenant_id = auth.get_tenant_id() OR
    auth.is_platform_admin()
  );

CREATE POLICY profile_delete_policy ON profiles
  FOR DELETE
  USING (
    tenant_id = auth.get_tenant_id() OR
    auth.is_platform_admin()
  );

-- ============================================================================
-- CONVERSATIONS POLICIES
-- ============================================================================

-- Tenant isolation for conversations
CREATE POLICY conversation_select_policy ON conversations
  FOR SELECT
  USING (
    tenant_id = auth.get_tenant_id() OR
    auth.is_platform_admin()
  );

CREATE POLICY conversation_insert_policy ON conversations
  FOR INSERT
  WITH CHECK (tenant_id = auth.get_tenant_id());

CREATE POLICY conversation_update_policy ON conversations
  FOR UPDATE
  USING (tenant_id = auth.get_tenant_id());

CREATE POLICY conversation_delete_policy ON conversations
  FOR DELETE
  USING (
    tenant_id = auth.get_tenant_id() OR
    auth.is_platform_admin()
  );

-- ============================================================================
-- MESSAGES POLICIES
-- ============================================================================

-- Tenant isolation for messages
CREATE POLICY message_select_policy ON messages
  FOR SELECT
  USING (
    tenant_id = auth.get_tenant_id() OR
    auth.is_platform_admin()
  );

CREATE POLICY message_insert_policy ON messages
  FOR INSERT
  WITH CHECK (tenant_id = auth.get_tenant_id());

CREATE POLICY message_update_policy ON messages
  FOR UPDATE
  USING (tenant_id = auth.get_tenant_id());

CREATE POLICY message_delete_policy ON messages
  FOR DELETE
  USING (
    tenant_id = auth.get_tenant_id() OR
    auth.is_platform_admin()
  );

-- ============================================================================
-- KNOWLEDGE DOCUMENTS POLICIES
-- ============================================================================

-- Tenant isolation for knowledge documents
CREATE POLICY knowledge_select_policy ON knowledge_documents
  FOR SELECT
  USING (
    tenant_id = auth.get_tenant_id() OR
    auth.is_platform_admin()
  );

CREATE POLICY knowledge_insert_policy ON knowledge_documents
  FOR INSERT
  WITH CHECK (tenant_id = auth.get_tenant_id());

CREATE POLICY knowledge_update_policy ON knowledge_documents
  FOR UPDATE
  USING (tenant_id = auth.get_tenant_id());

CREATE POLICY knowledge_delete_policy ON knowledge_documents
  FOR DELETE
  USING (tenant_id = auth.get_tenant_id());

-- ============================================================================
-- MESSAGE QUEUE POLICIES
-- ============================================================================

-- Tenant isolation for message queue
CREATE POLICY queue_select_policy ON message_queue
  FOR SELECT
  USING (
    tenant_id = auth.get_tenant_id() OR
    auth.is_platform_admin()
  );

CREATE POLICY queue_insert_policy ON message_queue
  FOR INSERT
  WITH CHECK (tenant_id = auth.get_tenant_id());

CREATE POLICY queue_update_policy ON message_queue
  FOR UPDATE
  USING (tenant_id = auth.get_tenant_id());

CREATE POLICY queue_delete_policy ON message_queue
  FOR DELETE
  USING (tenant_id = auth.get_tenant_id());

-- ============================================================================
-- CONVERSATION SESSIONS POLICIES
-- ============================================================================

-- Tenant isolation for sessions
CREATE POLICY session_select_policy ON conversation_sessions
  FOR SELECT
  USING (
    tenant_id = auth.get_tenant_id() OR
    auth.is_platform_admin()
  );

CREATE POLICY session_insert_policy ON conversation_sessions
  FOR INSERT
  WITH CHECK (tenant_id = auth.get_tenant_id());

CREATE POLICY session_update_policy ON conversation_sessions
  FOR UPDATE
  USING (tenant_id = auth.get_tenant_id());

CREATE POLICY session_delete_policy ON conversation_sessions
  FOR DELETE
  USING (tenant_id = auth.get_tenant_id());

-- ============================================================================
-- AI FEEDBACK POLICIES
-- ============================================================================

-- Tenant isolation for AI feedback
CREATE POLICY feedback_select_policy ON ai_feedback
  FOR SELECT
  USING (
    tenant_id = auth.get_tenant_id() OR
    auth.is_platform_admin()
  );

CREATE POLICY feedback_insert_policy ON ai_feedback
  FOR INSERT
  WITH CHECK (tenant_id = auth.get_tenant_id());

CREATE POLICY feedback_update_policy ON ai_feedback
  FOR UPDATE
  USING (tenant_id = auth.get_tenant_id());

CREATE POLICY feedback_delete_policy ON ai_feedback
  FOR DELETE
  USING (tenant_id = auth.get_tenant_id());

-- ============================================================================
-- SYSTEM METRICS POLICIES
-- ============================================================================

-- Platform admins can view all metrics, users can view their tenant's metrics
CREATE POLICY metrics_select_policy ON system_metrics
  FOR SELECT
  USING (
    tenant_id = auth.get_tenant_id() OR
    tenant_id IS NULL OR
    auth.is_platform_admin()
  );

-- Anyone authenticated can insert metrics (for system processes)
CREATE POLICY metrics_insert_policy ON system_metrics
  FOR INSERT
  WITH CHECK (
    tenant_id = auth.get_tenant_id() OR
    tenant_id IS NULL
  );

-- Only platform admins can delete metrics
CREATE POLICY metrics_delete_policy ON system_metrics
  FOR DELETE
  USING (auth.is_platform_admin());

-- ============================================================================
-- SERVICE ROLE BYPASS (for Edge Functions and background jobs)
-- ============================================================================

-- Note: Service role automatically bypasses RLS
-- This is used by Edge Functions and n8n workflows

