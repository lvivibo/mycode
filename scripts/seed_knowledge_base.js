#!/usr/bin/env node

/**
 * Knowledge Base Seeder
 * Generates embeddings for all knowledge documents
 */

require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const { generateEmbedding, getProviderInfo } = require('../config/ai-provider');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

/**
 * Update document with embedding
 */
async function updateDocumentEmbedding(docId, embedding) {
  const { error } = await supabase
    .from('knowledge_documents')
    .update({ embedding: JSON.stringify(embedding) })
    .eq('id', docId);

  if (error) {
    console.error(`Error updating document ${docId}:`, error);
    return false;
  }

  return true;
}

/**
 * Process all documents
 */
async function seedKnowledgeBase() {
  const providerInfo = getProviderInfo();

  console.log('🌱 Seeding Knowledge Base with Embeddings');
  console.log('═'.repeat(70));
  console.log(`AI Provider: ${providerInfo.name} (${providerInfo.provider})`);
  console.log(`Embedding Model: ${providerInfo.models.embedding}`);
  console.log(`Dimensions: ${providerInfo.embeddingDimensions}`);
  console.log('═'.repeat(70));

  // Get all documents without embeddings
  const { data: documents, error } = await supabase
    .from('knowledge_documents')
    .select('id, doc_type, title, content')
    .is('embedding', null)
    .eq('is_active', true);

  if (error) {
    console.error('Error fetching documents:', error);
    return;
  }

  if (documents.length === 0) {
    console.log('✅ All documents already have embeddings!');
    return;
  }

  console.log(`Found ${documents.length} documents without embeddings\n`);

  let processed = 0;
  let failed = 0;

  for (const doc of documents) {
    console.log(`Processing: [${doc.doc_type}] ${doc.title}`);
    
    // Combine title and content for better embeddings
    const text = `${doc.title}\n\n${doc.content}`;
    
    // Generate embedding
    const embedding = await generateEmbedding(text);
    
    if (!embedding) {
      console.log('  ❌ Failed to generate embedding');
      failed++;
      continue;
    }

    // Update document
    const success = await updateDocumentEmbedding(doc.id, embedding);
    
    if (success) {
      console.log('  ✅ Embedding saved');
      processed++;
    } else {
      console.log('  ❌ Failed to save embedding');
      failed++;
    }

    // Wait a bit to avoid rate limits
    await new Promise(resolve => setTimeout(resolve, 500));
  }

  console.log('\n' + '═'.repeat(70));
  console.log('📊 Summary');
  console.log('═'.repeat(70));
  console.log(`Total Documents: ${documents.length}`);
  console.log(`Processed: ${processed}`);
  console.log(`Failed: ${failed}`);
  console.log('\n✨ Seeding complete!');
}

/**
 * Verify embeddings
 */
async function verifyEmbeddings() {
  console.log('\n🔍 Verifying Embeddings');
  console.log('═'.repeat(70));

  const { data: docs, error } = await supabase
    .from('knowledge_documents')
    .select('id, doc_type, title, embedding')
    .eq('is_active', true);

  if (error) {
    console.error('Error fetching documents:', error);
    return;
  }

  const total = docs.length;
  const withEmbeddings = docs.filter(d => d.embedding !== null).length;
  const missing = docs.filter(d => d.embedding === null);

  console.log(`Total Documents: ${total}`);
  console.log(`With Embeddings: ${withEmbeddings}`);
  console.log(`Missing Embeddings: ${missing.length}`);

  if (missing.length > 0) {
    console.log('\n⚠️  Documents missing embeddings:');
    missing.forEach(doc => {
      console.log(`  - [${doc.doc_type}] ${doc.title}`);
    });
  } else {
    console.log('\n✅ All documents have embeddings!');
  }
}

/**
 * Main function
 */
async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--help')) {
    console.log(`
Knowledge Base Seeder

Usage:
  node seed_knowledge_base.js [options]

Options:
  --verify    Only verify embeddings, don't generate new ones
  --help      Show this help message

Examples:
  node seed_knowledge_base.js
  node seed_knowledge_base.js --verify
    `);
    return;
  }

  if (args.includes('--verify')) {
    await verifyEmbeddings();
    return;
  }

  await seedKnowledgeBase();
  await verifyEmbeddings();
}

// Run if called directly
if (require.main === module) {
  main().catch(console.error);
}

module.exports = { generateEmbedding, updateDocumentEmbedding, seedKnowledgeBase };

