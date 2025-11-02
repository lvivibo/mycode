#!/usr/bin/env node

/**
 * AI Provider Test Script
 * Quick test to verify your AI provider configuration
 */

require('dotenv').config();
const { 
  generateChatCompletion, 
  generateEmbedding, 
  getProviderInfo,
  estimateCost 
} = require('../config/ai-provider');

async function testChatCompletion() {
  console.log('\n💬 Testing Chat Completion...\n');
  
  try {
    const messages = [
      { 
        role: 'system', 
        content: 'You are a helpful swimming school assistant.' 
      },
      { 
        role: 'user', 
        content: 'What are your class schedules?' 
      }
    ];

    const startTime = Date.now();
    const response = await generateChatCompletion(messages, {
      temperature: 0.7,
      maxTokens: 200
    });
    const duration = Date.now() - startTime;

    const message = response.choices[0].message;
    const usage = response.usage;

    console.log('✅ Chat Completion Success!');
    console.log('\nResponse:');
    console.log('─'.repeat(60));
    console.log(message.content);
    console.log('─'.repeat(60));
    console.log(`\nTokens: ${usage.prompt_tokens} input + ${usage.completion_tokens} output = ${usage.total_tokens} total`);
    console.log(`Duration: ${duration}ms`);
    
    const cost = estimateCost(usage.prompt_tokens, usage.completion_tokens, 'chat');
    console.log(`Estimated Cost: $${cost.toFixed(6)}`);

    return true;
  } catch (error) {
    console.error('❌ Chat Completion Failed:', error.message);
    return false;
  }
}

async function testEmbedding() {
  console.log('\n🔢 Testing Embedding Generation...\n');
  
  try {
    const text = 'What are your swimming class schedules?';
    
    const startTime = Date.now();
    const embedding = await generateEmbedding(text);
    const duration = Date.now() - startTime;

    console.log('✅ Embedding Generation Success!');
    console.log(`\nText: "${text}"`);
    console.log(`Embedding Dimensions: ${embedding.length}`);
    console.log(`First 5 values: [${embedding.slice(0, 5).map(v => v.toFixed(4)).join(', ')}...]`);
    console.log(`Duration: ${duration}ms`);
    
    // Rough token estimate (1 token ≈ 4 chars)
    const tokens = Math.ceil(text.length / 4);
    const cost = estimateCost(tokens, 0, 'embedding');
    console.log(`Estimated Cost: $${cost.toFixed(6)}`);

    return true;
  } catch (error) {
    console.error('❌ Embedding Generation Failed:', error.message);
    if (error.message.includes('No embedding provider')) {
      console.log('\n💡 Tip: DeepSeek doesn\'t have embeddings. Add OPENAI_API_KEY to .env');
    }
    return false;
  }
}

async function main() {
  console.log('🧪 AI Provider Test');
  console.log('═'.repeat(70));

  // Show provider info
  const info = getProviderInfo();
  console.log(`\nActive Provider: ${info.name} (${info.provider})`);
  console.log(`Chat Model: ${info.models.chat}`);
  console.log(`Embedding Model: ${info.models.embedding}`);
  console.log(`Embedding Dimensions: ${info.embeddingDimensions}`);
  console.log('\nPricing (per 1M tokens):');
  console.log(`  Chat Input: $${info.pricing.chat.input.toFixed(2)}`);
  console.log(`  Chat Output: $${info.pricing.chat.output.toFixed(2)}`);
  console.log(`  Embeddings: $${info.pricing.embedding.toFixed(2)}`);

  // Run tests
  const chatSuccess = await testChatCompletion();
  const embeddingSuccess = await testEmbedding();

  // Summary
  console.log('\n' + '═'.repeat(70));
  console.log('📊 Test Summary');
  console.log('═'.repeat(70));
  console.log(`Chat Completion: ${chatSuccess ? '✅ PASS' : '❌ FAIL'}`);
  console.log(`Embedding Generation: ${embeddingSuccess ? '✅ PASS' : '❌ FAIL'}`);

  if (chatSuccess && embeddingSuccess) {
    console.log('\n🎉 All tests passed! Your AI provider is configured correctly.');
    console.log('\nNext steps:');
    console.log('1. npm run seed     # Generate embeddings for knowledge base');
    console.log('2. npm test         # Test the full system');
  } else {
    console.log('\n⚠️  Some tests failed. Please check your configuration.');
    console.log('\nTroubleshooting:');
    console.log('1. Verify your API keys in .env');
    console.log('2. Check your internet connection');
    console.log('3. See docs/AI_PROVIDER_SETUP.md for help');
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch(console.error);
}

