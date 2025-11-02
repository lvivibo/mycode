# 🚀 Setup Guide

Complete guide to setting up the WATI RAG POC from scratch.

## Prerequisites

Before you begin, ensure you have:

- ✅ [Node.js](https://nodejs.org/) 18+ installed
- ✅ [Supabase CLI](https://supabase.com/docs/guides/cli) installed
- ✅ [Git](https://git-scm.com/) installed
- ✅ **AI Provider API key** (choose one):
  - **DeepSeek** (recommended - 10x cheaper) - [Get key](https://platform.deepseek.com/)
  - **OpenAI** - [Get key](https://platform.openai.com/api-keys)
- ✅ Supabase account ([Sign up](https://supabase.com))
- ✅ (Optional) WATI account for production

## Step 1: Clone and Install

```bash
cd poc
npm install
```

## Step 2: Configure Environment Variables

```bash
cp .env.example .env
```

Edit `.env` with your credentials:

```env
# Supabase (get from https://app.supabase.com/project/YOUR_PROJECT/settings/api)
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

# AI Provider - Choose one
AI_PROVIDER=deepseek  # or openai

# DeepSeek (recommended - 10x cheaper than OpenAI)
DEEPSEEK_API_KEY=sk-...  # Get from https://platform.deepseek.com/
DEEPSEEK_BASE_URL=https://api.deepseek.com

# OpenAI (for embeddings or if using as main provider)
OPENAI_API_KEY=sk-...  # Get from https://platform.openai.com/api-keys

# WATI (optional - for production)
WATI_API_KEY=your-wati-key
WATI_WEBHOOK_SECRET=your-webhook-secret
```

**💡 See [AI_PROVIDER_SETUP.md](AI_PROVIDER_SETUP.md) for detailed configuration and cost comparison.**

## Step 3: Choose Deployment Method

### Option A: Local Development (Recommended for Testing)

1. **Start Supabase locally**:
   ```bash
   supabase start
   ```

2. **Run migrations**:
   ```bash
   supabase db reset
   ```

3. **Deploy Edge Function**:
   ```bash
   supabase functions serve wati-webhook
   ```

4. **Update `.env`**:
   ```env
   EDGE_FUNCTION_URL=http://localhost:54321/functions/v1/wati-webhook
   ```

### Option B: Cloud Deployment (Production)

1. **Link to your Supabase project**:
   ```bash
   supabase link --project-ref your-project-ref
   ```

2. **Push migrations**:
   ```bash
   supabase db push
   ```

3. **Deploy Edge Function**:
   ```bash
   supabase functions deploy wati-webhook --no-verify-jwt
   ```

4. **Set secrets**:
   ```bash
   supabase secrets set WATI_WEBHOOK_SECRET=your-secret
   ```

5. **Update `.env`**:
   ```env
   EDGE_FUNCTION_URL=https://your-project.supabase.co/functions/v1/wati-webhook
   ```

## Step 4: Seed Knowledge Base

Generate embeddings for all knowledge documents:

```bash
npm run seed
```

This will:
- Fetch all documents from the database
- Generate OpenAI embeddings for each
- Store embeddings in the `knowledge_documents` table

**Expected output**:
```
🌱 Seeding Knowledge Base with Embeddings
Found 10 documents without embeddings

Processing: [faq] Class Schedule
  ✅ Embedding saved
...

📊 Summary
Total Documents: 10
Processed: 10
Failed: 0
```

## Step 5: Set Up n8n

### Option A: Docker (Recommended)

```bash
docker run -d \
  --name n8n \
  -p 5678:5678 \
  -e N8N_BASIC_AUTH_ACTIVE=true \
  -e N8N_BASIC_AUTH_USER=admin \
  -e N8N_BASIC_AUTH_PASSWORD=admin \
  -v ~/.n8n:/home/node/.n8n \
  n8nio/n8n
```

### Option B: npm

```bash
npm install -g n8n
n8n start
```

### Configure n8n

1. **Open n8n**: http://localhost:5678

2. **Add Credentials**:
   - **PostgreSQL** (Supabase):
     - Host: `db.your-project.supabase.co`
     - Database: `postgres`
     - User: `postgres`
     - Password: Your database password
     - Port: `5432`
     - SSL: Enabled

   - **OpenAI API**:
     - API Key: Your OpenAI API key

   - **HTTP Header Auth** (WATI):
     - Name: `Authorization`
     - Value: `Bearer your-wati-api-key`

3. **Import Workflows**:
   - Go to **Workflows** → **Import from File**
   - Import `n8n/workflows/rag_message_processor.json`
   - Import `n8n/workflows/feedback_aggregator.json`

4. **Update Workflow Settings**:
   - Open each workflow
   - Update credential references
   - Update tenant IDs if needed
   - **Activate** workflows

## Step 6: Test the System

### Test 1: RAG Retrieval

```bash
npm run test:rag
```

**Expected output**:
```
📚 Knowledge Base Status
Total Documents: 10
With Embeddings: 10 (100.0%)

📝 Query: "What time are the swimming classes?"
✅ Found 3 relevant documents

1. [FAQ] Class Schedule
   Similarity: 89.2%
   ...
```

### Test 2: WhatsApp Simulation

```bash
npm test
```

**Expected output**:
```
🏊 WATI WhatsApp Message Simulator
📤 Sending webhook...
Message: Hi, I'm interested in swimming classes for my 6-year-old daughter.
✅ Webhook processed successfully

⏳ Waiting for AI response...
🤖 AI Response:
────────────────────────────────────────────────────────────
Hello! 👋 Thank you for your interest in Splash Swim School!

For a 6-year-old, we recommend our Beginner Classes (5-8 years) 
which run Monday to Saturday from 10:30 AM - 11:30 AM.

We offer a $25 trial class so your daughter can try it out first!
Would you like to book a trial class? 🏊‍♀️
────────────────────────────────────────────────────────────
Confidence: 92.0%
```

### Test 3: Custom Message

```bash
node tests/simulate_whatsapp.js --message "What are your prices?"
```

## Step 7: Verify in Supabase Dashboard

1. Open https://app.supabase.com/project/YOUR_PROJECT/editor

2. Check tables:
   - `conversations` - Should have 1+ conversation
   - `messages` - Should have inbound + outbound messages
   - `message_queue` - Should show completed items
   - `ai_feedback` - Should have feedback records

3. Run SQL query:
   ```sql
   SELECT 
     c.parent_name,
     m.direction,
     m.content,
     m.ai_confidence,
     m.created_at
   FROM conversations c
   JOIN messages m ON m.conversation_id = c.id
   ORDER BY m.created_at DESC
   LIMIT 10;
   ```

## Step 8: Monitor Performance

### View Metrics

```sql
SELECT 
  metric_type,
  metric_name,
  AVG(metric_value) as avg_value,
  MAX(metric_value) as max_value
FROM system_metrics
WHERE timestamp > NOW() - INTERVAL '1 hour'
GROUP BY metric_type, metric_name;
```

### Check Queue Status

```sql
SELECT 
  status,
  COUNT(*) as count,
  AVG(EXTRACT(EPOCH FROM (completed_at - created_at))) as avg_processing_time
FROM message_queue
WHERE created_at > NOW() - INTERVAL '1 hour'
GROUP BY status;
```

## Troubleshooting

### Issue: "No documents found" in RAG test

**Solution**: Run the seed script
```bash
npm run seed
```

### Issue: Edge Function not receiving webhooks

**Solution**: Check function logs
```bash
supabase functions logs wati-webhook --tail
```

### Issue: n8n workflow not triggering

**Solutions**:
1. Check workflow is activated
2. Verify credentials are correct
3. Check n8n execution logs
4. Test manual execution

### Issue: OpenAI rate limit errors

**Solutions**:
1. Add delays between requests
2. Upgrade OpenAI plan
3. Use GPT-3.5 instead of GPT-4 for testing

### Issue: Database connection errors

**Solutions**:
1. Verify Supabase credentials
2. Check if project is paused
3. Verify IP allowlist (if configured)

## Next Steps

1. ✅ **Add More Knowledge**: Edit `supabase/migrations/005_seed_data.sql`
2. ✅ **Customize Prompts**: Edit n8n workflow "Assemble Context" node
3. ✅ **Connect Real WATI**: Configure webhook in WATI dashboard
4. ✅ **Build Dashboard**: Create Next.js frontend
5. ✅ **Deploy to Production**: Use provided Terraform configs

## Production Checklist

Before going to production:

- [ ] Enable WATI signature verification
- [ ] Set up proper authentication
- [ ] Configure rate limiting
- [ ] Set up monitoring and alerting
- [ ] Enable database backups
- [ ] Configure CORS properly
- [ ] Add error tracking (Sentry)
- [ ] Set up CI/CD pipeline
- [ ] Load test the system
- [ ] Document API endpoints

## Support

For issues or questions:
1. Check logs: `supabase functions logs wati-webhook`
2. Review n8n execution history
3. Check Supabase dashboard for errors
4. Verify all credentials are correct

---

**Congratulations!** 🎉 Your WATI RAG POC is now running!

