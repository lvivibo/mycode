/**
 * AI Provider Configuration
 * Supports multiple LLM providers with unified interface
 */

require('dotenv').config();
const OpenAI = require('openai');

// Provider configurations
const PROVIDERS = {
  deepseek: {
    name: 'DeepSeek',
    baseURL: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
    apiKey: process.env.DEEPSEEK_API_KEY,
    models: {
      chat: 'deepseek-chat',
      embedding: 'deepseek-chat', // DeepSeek doesn't have dedicated embedding model
    },
    embeddingDimensions: 1536, // Compatible with OpenAI
    pricing: {
      chat: { input: 0.27, output: 1.10 }, // per 1M tokens (USD)
      embedding: 0.27
    }
  },
  openai: {
    name: 'OpenAI',
    baseURL: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    apiKey: process.env.OPENAI_API_KEY,
    models: {
      chat: 'gpt-4-turbo-preview',
      embedding: 'text-embedding-ada-002',
    },
    embeddingDimensions: 1536,
    pricing: {
      chat: { input: 10.00, output: 30.00 }, // per 1M tokens (USD)
      embedding: 0.10
    }
  }
};

// Get active provider from environment
const activeProvider = process.env.AI_PROVIDER || 'deepseek';

if (!PROVIDERS[activeProvider]) {
  throw new Error(`Unknown AI provider: ${activeProvider}. Available: ${Object.keys(PROVIDERS).join(', ')}`);
}

const config = PROVIDERS[activeProvider];

if (!config.apiKey) {
  throw new Error(`API key not found for provider: ${activeProvider}. Set ${activeProvider.toUpperCase()}_API_KEY in .env`);
}

// Create OpenAI-compatible client
const client = new OpenAI({
  apiKey: config.apiKey,
  baseURL: config.baseURL
});

/**
 * Generate chat completion
 */
async function generateChatCompletion(messages, options = {}) {
  const response = await client.chat.completions.create({
    model: options.model || config.models.chat,
    messages: messages,
    temperature: options.temperature || 0.7,
    max_tokens: options.maxTokens || 500,
    ...options
  });

  return response;
}

/**
 * Generate embedding
 * Note: DeepSeek doesn't have a dedicated embedding model yet
 * For DeepSeek, we use a workaround or recommend using a separate embedding service
 */
async function generateEmbedding(text, options = {}) {
  if (activeProvider === 'deepseek') {
    // DeepSeek workaround: Use OpenAI for embeddings or a local model
    console.warn('⚠️  DeepSeek does not have a dedicated embedding API.');
    console.warn('   Options:');
    console.warn('   1. Use OpenAI for embeddings (set OPENAI_API_KEY)');
    console.warn('   2. Use local embedding model (e.g., sentence-transformers)');
    console.warn('   3. Use Cohere/Voyage AI for embeddings');
    
    // Fallback to OpenAI if available
    if (process.env.OPENAI_API_KEY) {
      console.log('   → Falling back to OpenAI embeddings');
      const openaiClient = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY,
        baseURL: 'https://api.openai.com/v1'
      });
      
      const response = await openaiClient.embeddings.create({
        model: 'text-embedding-ada-002',
        input: text
      });
      
      return response.data[0].embedding;
    }
    
    throw new Error('No embedding provider available. Set OPENAI_API_KEY or use a local embedding model.');
  }

  // For OpenAI and other providers with embedding support
  const response = await client.embeddings.create({
    model: options.model || config.models.embedding,
    input: text
  });

  return response.data[0].embedding;
}

/**
 * Estimate cost for a request
 */
function estimateCost(inputTokens, outputTokens = 0, type = 'chat') {
  const pricing = config.pricing[type];
  
  if (type === 'chat') {
    const inputCost = (inputTokens / 1000000) * pricing.input;
    const outputCost = (outputTokens / 1000000) * pricing.output;
    return inputCost + outputCost;
  } else {
    return (inputTokens / 1000000) * pricing;
  }
}

/**
 * Get provider info
 */
function getProviderInfo() {
  return {
    provider: activeProvider,
    name: config.name,
    models: config.models,
    pricing: config.pricing,
    embeddingDimensions: config.embeddingDimensions
  };
}

module.exports = {
  client,
  config,
  activeProvider,
  generateChatCompletion,
  generateEmbedding,
  estimateCost,
  getProviderInfo,
  PROVIDERS
};

