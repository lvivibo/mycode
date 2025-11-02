# 🤖 AI Provider Setup Guide

This POC supports multiple AI providers with minimal configuration changes.

## Supported Providers

| Provider | Chat | Embeddings | Fine-tuning | Cost (per 1M tokens) |
|----------|------|------------|-------------|----------------------|
| **DeepSeek** ✅ | ✅ deepseek-chat | ⚠️ Use OpenAI | ❌ | $0.27 - $1.10 |
| **OpenAI** | ✅ GPT-4 | ✅ ada-002 | ✅ | $10 - $30 |
| **Anthropic** | ✅ Claude 3.5 | ⚠️ Use OpenAI | ❌ | $3 - $15 |
| **Local** | ✅ Llama 3 | ✅ all-MiniLM | ✅ | Free |

---

## Option 1: DeepSeek (Recommended) ⭐

### Why DeepSeek?

- ✅ **10-20x cheaper** than OpenAI
- ✅ **High quality** - comparable to GPT-4
- ✅ **API compatible** - drop-in replacement
- ✅ **Fast** - low latency
- ✅ **Great for Chinese** - if needed

### Setup Steps

#### 1. Get DeepSeek API Key

1. Visit https://platform.deepseek.com/
2. Sign up for an account
3. Go to API Keys section
4. Create a new API key
5. Copy the key (starts with `sk-`)

#### 2. Configure Environment

Edit `.env`:

```env
# AI Provider
AI_PROVIDER=deepseek

# DeepSeek Configuration
DEEPSEEK_API_KEY=sk-your-deepseek-api-key-here
DEEPSEEK_BASE_URL=https://api.deepseek.com

# OpenAI for Embeddings (DeepSeek doesn't have embedding API yet)
OPENAI_API_KEY=sk-your-openai-api-key-here
```

#### 3. Update n8n Credentials

In n8n:

1. **Add HTTP Request credential** for DeepSeek:
   - Name: `DeepSeek API`
   - Type: `Header Auth`
   - Header Name: `Authorization`
   - Header Value: `Bearer YOUR_DEEPSEEK_API_KEY`

2. **Keep OpenAI credential** for embeddings:
   - Name: `OpenAI API`
   - API Key: Your OpenAI key

#### 4. Update n8n Workflow Nodes

In `rag_message_processor.json`:

**For Chat Completion** (Replace OpenAI node):
```json
{
  "name": "Generate Response (DeepSeek)",
  "type": "n8n-nodes-base.httpRequest",
  "parameters": {
    "url": "https://api.deepseek.com/v1/chat/completions",
    "authentication": "genericCredentialType",
    "genericAuthType": "httpHeaderAuth",
    "method": "POST",
    "sendBody": true,
    "bodyParameters": {
      "parameters": [
        {
          "name": "model",
          "value": "deepseek-chat"
        },
        {
          "name": "messages",
          "value": "={{ $json.messages }}"
        },
        {
          "name": "temperature",
          "value": 0.7
        },
        {
          "name": "max_tokens",
          "value": 500
        }
      ]
    }
  }
}
```

**For Embeddings** (Keep OpenAI):
```json
{
  "name": "Generate Embedding",
  "type": "n8n-nodes-base.openAi",
  "parameters": {
    "resource": "embedding",
    "model": "text-embedding-ada-002",
    "text": "={{ $json.content }}"
  }
}
```

---

## Option 2: OpenAI (Original)

### Setup Steps

#### 1. Get OpenAI API Key

1. Visit https://platform.openai.com/api-keys
2. Create a new API key
3. Copy the key

#### 2. Configure Environment

Edit `.env`:

```env
# AI Provider
AI_PROVIDER=openai

# OpenAI Configuration
OPENAI_API_KEY=sk-your-openai-api-key-here
OPENAI_BASE_URL=https://api.openai.com/v1
```

#### 3. n8n Configuration

Use the existing OpenAI nodes in the workflows - no changes needed.

---

## Option 3: Hybrid Approach (Best Cost/Performance) 🎯

Use DeepSeek for chat, OpenAI for embeddings:

```env
# AI Provider
AI_PROVIDER=deepseek

# DeepSeek for Chat (cheap)
DEEPSEEK_API_KEY=sk-your-deepseek-api-key
DEEPSEEK_BASE_URL=https://api.deepseek.com

# OpenAI for Embeddings (best quality)
OPENAI_API_KEY=sk-your-openai-api-key
```

**Cost Comparison** (1M tokens):

| Task | OpenAI Only | Hybrid | Savings |
|------|-------------|--------|---------|
| Chat (1M input) | $10.00 | $0.27 | **97%** |
| Chat (1M output) | $30.00 | $1.10 | **96%** |
| Embeddings (1M) | $0.10 | $0.10 | 0% |
| **Total** | **$40.10** | **$1.47** | **96%** |

---

## Testing Your Configuration

### 1. Test Embeddings

```bash
npm run test:rag -- --query "What are your prices?"
```

Expected output:
```
🧪 RAG System Test
AI Provider: DeepSeek (deepseek)
✅ Found 3 relevant documents
```

### 2. Test Chat Completion

```bash
node -e "
const { generateChatCompletion, getProviderInfo } = require('./config/ai-provider');
console.log('Provider:', getProviderInfo());
generateChatCompletion([
  { role: 'user', content: 'Say hello!' }
]).then(r => console.log('Response:', r.choices[0].message.content));
"
```

### 3. Full System Test

```bash
npm test
```

---

## Troubleshooting

### Error: "API key not found"

**Solution**: Check your `.env` file has the correct key:
```bash
cat .env | grep API_KEY
```

### Error: "No embedding provider available"

**Solution**: DeepSeek doesn't have embeddings. Add OpenAI key:
```env
OPENAI_API_KEY=sk-...
```

### Error: "Rate limit exceeded"

**Solution**: 
- DeepSeek: Upgrade your plan
- OpenAI: Add payment method or wait

### n8n workflow fails

**Solution**: Update the HTTP Request node URL to match your provider:
- DeepSeek: `https://api.deepseek.com/v1/chat/completions`
- OpenAI: `https://api.openai.com/v1/chat/completions`

---

## Cost Estimation

### DeepSeek Pricing (as of 2024)

- **Input**: $0.27 per 1M tokens
- **Output**: $1.10 per 1M tokens
- **Cache hits**: $0.014 per 1M tokens (95% cheaper!)

### Example: 1000 conversations

Assumptions:
- Average input: 500 tokens (context + question)
- Average output: 200 tokens (response)
- 1000 conversations

**DeepSeek Cost**:
- Input: (500 × 1000 / 1,000,000) × $0.27 = **$0.14**
- Output: (200 × 1000 / 1,000,000) × $1.10 = **$0.22**
- **Total: $0.36**

**OpenAI Cost**:
- Input: (500 × 1000 / 1,000,000) × $10.00 = **$5.00**
- Output: (200 × 1000 / 1,000,000) × $30.00 = **$6.00**
- **Total: $11.00**

**Savings: $10.64 (97%)**

---

## Switching Providers

To switch from one provider to another:

1. Update `.env`:
   ```env
   AI_PROVIDER=deepseek  # or openai
   ```

2. Restart your services:
   ```bash
   # If using local Supabase
   supabase functions serve wati-webhook --env-file .env
   
   # If using n8n
   # Restart n8n and update credentials
   ```

3. Test:
   ```bash
   npm test
   ```

That's it! The code automatically uses the configured provider.

---

## Recommendations

### For POC/Testing
✅ **Use DeepSeek** - Cheap and fast

### For Production (Low Budget)
✅ **Use Hybrid** - DeepSeek for chat, OpenAI for embeddings

### For Production (Best Quality)
✅ **Use OpenAI** - Best quality and fine-tuning support

### For Privacy-Sensitive
✅ **Use Local Models** - Full control, no data leaves your servers

