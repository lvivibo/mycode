#!/usr/bin/env node

/**
 * RAG System Tester
 * Tests vector similarity search and document retrieval
 */

require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const { generateEmbedding, getProviderInfo } = require('../config/ai-provider');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const TEST_QUERIES = [
  "What time are the swimming classes?",
  "How much does it cost?",
  "What should I bring to class?",
  "Do you have weekend classes?",
  "What's your cancellation policy?",
  "My child is afraid of water",
  "Are there any discounts?"
];

// generateEmbedding is now imported from ai-provider.js

/**
 * Search knowledge base
 */
async function searchKnowledgeBase(embedding, tenantId, topK = 3, threshold = 0.7) {
  try {
    const { data, error } = await supabase.rpc('search_knowledge_base', {
      p_tenant_id: tenantId,
      p_query_embedding: JSON.stringify(embedding),
      p_top_k: topK,
      p_similarity_threshold: threshold
    });

    if (error) {
      console.error('Error searching knowledge base:', error);
      return [];
    }

    return data || [];
  } catch (error) {
    console.error('Error in search:', error.message);
    return [];
  }
}

/**
 * Test a single query
 */
async function testQuery(query, tenantId) {
  console.log('\n' + '═'.repeat(70));
  console.log(`📝 Query: "${query}"`);
  console.log('─'.repeat(70));

  // Generate embedding
  console.log('⏳ Generating embedding...');
  const embedding = await generateEmbedding(query);
  
  if (!embedding) {
    console.log('❌ Failed to generate embedding');
    return;
  }

  console.log('✅ Embedding generated');

  // Search knowledge base
  console.log('🔍 Searching knowledge base...');
  const results = await searchKnowledgeBase(embedding, tenantId);

  if (results.length === 0) {
    console.log('❌ No results found');
    return;
  }

  console.log(`✅ Found ${results.length} relevant documents\n`);

  // Display results
  results.forEach((doc, index) => {
    console.log(`${index + 1}. [${doc.doc_type.toUpperCase()}] ${doc.title}`);
    console.log(`   Similarity: ${(doc.similarity * 100).toFixed(1)}%`);
    console.log(`   Preview: ${doc.content.substring(0, 100)}...`);
    console.log('');
  });

  return results;
}

/**
 * Test all queries
 */
async function testAll() {
  const tenantId = process.env.DEFAULT_TENANT_ID;
  const providerInfo = getProviderInfo();

  console.log('🧪 RAG System Test');
  console.log('═'.repeat(70));
  console.log(`AI Provider: ${providerInfo.name} (${providerInfo.provider})`);
  console.log(`Tenant ID: ${tenantId}`);
  console.log(`Test Queries: ${TEST_QUERIES.length}`);

  const results = [];

  for (const query of TEST_QUERIES) {
    const queryResults = await testQuery(query, tenantId);
    results.push({
      query,
      found: queryResults ? queryResults.length : 0,
      avgSimilarity: queryResults && queryResults.length > 0
        ? queryResults.reduce((sum, r) => sum + r.similarity, 0) / queryResults.length
        : 0
    });

    // Wait a bit between queries to avoid rate limits
    await new Promise(resolve => setTimeout(resolve, 500));
  }

  // Summary
  console.log('\n' + '═'.repeat(70));
  console.log('📊 Test Summary');
  console.log('═'.repeat(70));

  const totalQueries = results.length;
  const successfulQueries = results.filter(r => r.found > 0).length;
  const avgDocs = results.reduce((sum, r) => sum + r.found, 0) / totalQueries;
  const avgSimilarity = results.reduce((sum, r) => sum + r.avgSimilarity, 0) / totalQueries;

  console.log(`Total Queries: ${totalQueries}`);
  console.log(`Successful: ${successfulQueries} (${(successfulQueries / totalQueries * 100).toFixed(1)}%)`);
  console.log(`Avg Documents Found: ${avgDocs.toFixed(1)}`);
  console.log(`Avg Similarity: ${(avgSimilarity * 100).toFixed(1)}%`);

  console.log('\n✨ Test complete!');
}

/**
 * Check knowledge base status
 */
async function checkKnowledgeBase() {
  const tenantId = process.env.DEFAULT_TENANT_ID;

  console.log('📚 Knowledge Base Status');
  console.log('═'.repeat(70));

  const { data: docs, error } = await supabase
    .from('knowledge_documents')
    .select('id, doc_type, title, embedding')
    .eq('tenant_id', tenantId)
    .eq('is_active', true);

  if (error) {
    console.error('Error fetching documents:', error);
    return;
  }

  const total = docs.length;
  const withEmbeddings = docs.filter(d => d.embedding !== null).length;
  const byType = docs.reduce((acc, doc) => {
    acc[doc.doc_type] = (acc[doc.doc_type] || 0) + 1;
    return acc;
  }, {});

  console.log(`Total Documents: ${total}`);
  console.log(`With Embeddings: ${withEmbeddings} (${(withEmbeddings / total * 100).toFixed(1)}%)`);
  console.log('\nBy Type:');
  Object.entries(byType).forEach(([type, count]) => {
    console.log(`  ${type}: ${count}`);
  });

  if (withEmbeddings < total) {
    console.log('\n⚠️  Warning: Some documents are missing embeddings');
    console.log('   Run: node scripts/seed_knowledge_base.js');
  }

  console.log('');
}

/**
 * Main function
 */
async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--help')) {
    console.log(`
RAG System Tester

Usage:
  node test_rag.js [options]

Options:
  --query <text>    Test a specific query
  --status          Check knowledge base status only
  --help            Show this help message

Examples:
  node test_rag.js
  node test_rag.js --query "What are your prices?"
  node test_rag.js --status
    `);
    return;
  }

  if (args.includes('--status')) {
    await checkKnowledgeBase();
    return;
  }

  const queryIndex = args.indexOf('--query');
  if (queryIndex !== -1 && args[queryIndex + 1]) {
    const tenantId = process.env.DEFAULT_TENANT_ID;
    await checkKnowledgeBase();
    await testQuery(args[queryIndex + 1], tenantId);
    return;
  }

  // Run all tests
  await checkKnowledgeBase();
  await testAll();
}

// Run if called directly
if (require.main === module) {
  main().catch(console.error);
}

module.exports = { searchKnowledgeBase, testQuery };

