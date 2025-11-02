# 🚀 WATI RAG POC - AI-Powered WhatsApp Automation

A minimal proof-of-concept demonstrating an AI-powered WhatsApp automation system for multi-tenant swim school SaaS using WATI, Supabase, n8n, and OpenAI RAG.

## 📋 What's Included

This POC demonstrates:
- ✅ **Multi-tenant architecture** with Supabase RLS
- ✅ **WATI WhatsApp integration** with webhook handling
- ✅ **RAG pipeline** using pgvector and OpenAI
- ✅ **Feedback loop** for continuous AI improvement
- ✅ **Message simulation** for testing without real WhatsApp

## 🏗️ Architecture

```
Parent → WATI → Edge Function → Supabase DB → n8n → OpenAI → Response
                                      ↓
                                  pgvector
                                (Knowledge Base)
```

## 📁 Repository Structure

```
poc/
├── README.md                          # This file
├── .env.example                       # Environment variables template
├── package.json                       # Node.js dependencies
│
├── supabase/                          # Supabase configuration
│   ├── config.toml                    # Supabase project config
│   ├── migrations/
│   │   ├── 001_create_tables.sql
│   │   ├── 002_create_rls_policies.sql
│   │   ├── 003_create_functions.sql
│   │   ├── 004_create_indexes.sql
│   │   └── 005_seed_data.sql
│   └── functions/
│       └── wati-webhook/
│           └── index.ts
│
├── n8n/                               # n8n workflows
│   └── workflows/
│       ├── rag_message_processor.json
│       └── feedback_aggregator.json
│
├── tests/                             # Testing & simulation
│   ├── simulate_whatsapp.js
│   ├── sample_messages.json
│   └── test_rag.js
│
├── scripts/                           # Utility scripts
│   ├── setup.sh
│   └── seed_knowledge_base.js
│
└── docs/
    ├── SETUP.md                       # Detailed setup guide
    └── TESTING.md                     # Testing guide
```

## 🚀 Quick Start (5 Minutes)

### Prerequisites

- [Supabase CLI](https://supabase.com/docs/guides/cli) installed
- [Node.js](https://nodejs.org/) 18+ installed
- [n8n](https://n8n.io/) instance (or Docker)
- **AI Provider API key** (choose one):
  - **DeepSeek** (recommended - 10x cheaper) - [Get key](https://platform.deepseek.com/)
  - **OpenAI** - [Get key](https://platform.openai.com/api-keys)
- WATI account (optional for simulation)

### Step 1: Clone and Install

```bash
cd poc
npm install
```

### Step 2: Configure Environment

```bash
cp .env.example .env
```

Edit `.env` with your credentials:
```env
# Supabase
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

# AI Provider (choose one)
AI_PROVIDER=deepseek  # or openai

# DeepSeek (recommended - 10x cheaper)
DEEPSEEK_API_KEY=sk-...
DEEPSEEK_BASE_URL=https://api.deepseek.com

# OpenAI (for embeddings or if using OpenAI as main provider)
OPENAI_API_KEY=sk-...

# WATI (optional for simulation)
WATI_API_KEY=your-wati-key
WATI_WEBHOOK_SECRET=your-webhook-secret
```

**💡 Tip**: See [docs/AI_PROVIDER_SETUP.md](docs/AI_PROVIDER_SETUP.md) for detailed AI provider configuration.

### Step 3: Deploy Supabase Schema

```bash
# Start local Supabase (optional)
supabase start

# Or link to cloud project
supabase link --project-ref your-project-ref

# Run migrations
supabase db push
```

### Step 4: Deploy Edge Function

```bash
supabase functions deploy wati-webhook
```

### Step 5: Import n8n Workflows

1. Open your n8n instance
2. Go to **Workflows** → **Import from File**
3. Import `n8n/workflows/rag_message_processor.json`
4. Import `n8n/workflows/feedback_aggregator.json`
5. Configure credentials (Supabase, OpenAI)
6. Activate workflows

### Step 6: Seed Knowledge Base

```bash
node scripts/seed_knowledge_base.js
```

### Step 7: Test with Simulation

```bash
# Simulate a parent sending a WhatsApp message
node tests/simulate_whatsapp.js

# Test RAG retrieval
node tests/test_rag.js
```

## 🎯 What You'll See

1. **Simulated parent message** → "What are your swimming class schedules?"
2. **Webhook receives** and stores message in Supabase
3. **n8n workflow triggers** automatically
4. **RAG retrieves** relevant documents from knowledge base
5. **OpenAI generates** contextual response
6. **Response stored** in database with AI confidence score
7. **Feedback tracked** for future model improvement

## 📊 View Results

### Option 1: Supabase Dashboard
```
https://app.supabase.com/project/YOUR_PROJECT/editor
```

Check tables:
- `conversations` - All conversations
- `messages` - Inbound and AI-generated messages
- `knowledge_documents` - Your knowledge base
- `ai_feedback` - Feedback for model training

### Option 2: SQL Query
```sql
-- View latest conversation
SELECT 
  c.id,
  c.parent_phone,
  m.direction,
  m.content,
  m.ai_confidence,
  m.created_at
FROM conversations c
JOIN messages m ON m.conversation_id = c.id
ORDER BY m.created_at DESC
LIMIT 10;
```

## 🧪 Testing Scenarios

### Scenario 1: Basic FAQ
```bash
node tests/simulate_whatsapp.js --message "What are your class times?"
```

### Scenario 2: Booking Intent
```bash
node tests/simulate_whatsapp.js --message "I want to book a trial class"
```

### Scenario 3: Pricing Question
```bash
node tests/simulate_whatsapp.js --message "How much does it cost?"
```

## 🔧 Configuration

### Adjust RAG Parameters

Edit `n8n/workflows/rag_message_processor.json`:
- `top_k`: Number of documents to retrieve (default: 3)
- `similarity_threshold`: Minimum similarity score (default: 0.7)
- `ai_confidence_threshold`: Minimum confidence to auto-send (default: 0.8)

### Customize Knowledge Base

Edit `scripts/seed_knowledge_base.js` to add your own:
- FAQs
- Standard Operating Procedures
- Promotions
- Policies

## 📈 Monitoring

### View Metrics
```sql
-- AI performance metrics
SELECT 
  DATE(created_at) as date,
  COUNT(*) as total_messages,
  AVG(ai_confidence) as avg_confidence,
  COUNT(*) FILTER (WHERE ai_confidence > 0.8) as high_confidence_count
FROM messages
WHERE is_ai_generated = true
GROUP BY DATE(created_at)
ORDER BY date DESC;
```

### Check RAG Performance
```sql
-- Document usage statistics
SELECT 
  kd.title,
  COUNT(af.id) as usage_count,
  AVG(af.conversion_occurred::int) as conversion_rate
FROM knowledge_documents kd
LEFT JOIN ai_feedback af ON af.retrieved_docs @> ARRAY[kd.id]
GROUP BY kd.id, kd.title
ORDER BY usage_count DESC;
```

## 🐛 Troubleshooting

### Issue: Edge Function not receiving webhooks
**Solution**: Check Supabase function logs
```bash
supabase functions logs wati-webhook
```

### Issue: n8n workflow not triggering
**Solution**: 
1. Check n8n execution logs
2. Verify Supabase webhook is configured
3. Test manual execution

### Issue: RAG returns no results
**Solution**:
1. Verify knowledge base has embeddings
2. Check similarity threshold (lower it for testing)
3. Run: `node tests/test_rag.js`

### Issue: OpenAI API errors
**Solution**:
1. Verify API key in `.env`
2. Check rate limits
3. Review n8n OpenAI node configuration

## 🎓 Learning Resources

- [Supabase Documentation](https://supabase.com/docs)
- [n8n Documentation](https://docs.n8n.io/)
- [pgvector Guide](https://github.com/pgvector/pgvector)
- [OpenAI API Reference](https://platform.openai.com/docs)
- [WATI API Docs](https://docs.wati.io/)

## 🚀 Next Steps

After testing the POC:

1. **Add real WATI integration** - Replace simulation with actual webhooks
2. **Build Next.js dashboard** - Visualize conversations and metrics
3. **Implement feedback loop** - Enable automated model fine-tuning
4. **Add more tenants** - Test multi-tenancy with multiple swim schools
5. **Deploy to production** - Use the provided Terraform configs

## 📝 Notes

- This is a **minimal POC** for demonstration purposes
- Production deployment requires additional security hardening
- Rate limiting and error handling should be enhanced
- Consider adding authentication for webhook endpoints

## 🤝 Support

For questions or issues:
1. Check `docs/SETUP.md` for detailed instructions
2. Review `docs/TESTING.md` for testing scenarios
3. Inspect Supabase and n8n logs

## 📄 License

This POC is provided as-is for interview evaluation purposes.

---

**Built with** ❤️ **using Supabase, n8n, OpenAI, and WATI**

