#!/usr/bin/env node

/**
 * POC Verification Script
 * Checks if all required files exist and are valid
 */

const fs = require('fs');
const path = require('path');

const REQUIRED_FILES = [
  // Configuration
  { path: 'package.json', type: 'json', description: 'Node.js dependencies' },
  { path: '.env.example', type: 'text', description: 'Environment template' },
  { path: 'supabase/config.toml', type: 'text', description: 'Supabase config' },
  
  // SQL Migrations
  { path: 'supabase/migrations/001_create_tables.sql', type: 'sql', description: 'Database tables' },
  { path: 'supabase/migrations/002_create_rls_policies.sql', type: 'sql', description: 'RLS policies' },
  { path: 'supabase/migrations/003_create_functions.sql', type: 'sql', description: 'PostgreSQL functions' },
  { path: 'supabase/migrations/004_create_indexes.sql', type: 'sql', description: 'Performance indexes' },
  { path: 'supabase/migrations/005_seed_data.sql', type: 'sql', description: 'Seed data' },
  
  // Edge Functions
  { path: 'supabase/functions/wati-webhook/index.ts', type: 'typescript', description: 'WATI webhook handler' },
  
  // n8n Workflows
  { path: 'n8n/workflows/rag_message_processor.json', type: 'json', description: 'RAG processor workflow' },
  { path: 'n8n/workflows/feedback_aggregator.json', type: 'json', description: 'Feedback aggregator workflow' },
  
  // Scripts
  { path: 'scripts/seed_knowledge_base.js', type: 'javascript', description: 'Embedding generator' },
  { path: 'tests/simulate_whatsapp.js', type: 'javascript', description: 'WhatsApp simulator' },
  { path: 'tests/test_rag.js', type: 'javascript', description: 'RAG tester' },
  { path: 'tests/sample_messages.json', type: 'json', description: 'Test scenarios' },
  
  // Documentation
  { path: 'README.md', type: 'markdown', description: 'Main README' },
  { path: 'POC_SUMMARY.md', type: 'markdown', description: 'POC summary' },
  { path: 'docs/SETUP.md', type: 'markdown', description: 'Setup guide' },
  { path: 'docs/TESTING.md', type: 'markdown', description: 'Testing guide' },
];

const REQUIRED_DEPENDENCIES = [
  '@supabase/supabase-js',
  'dotenv',
  'openai'
];

const REQUIRED_SQL_TABLES = [
  'tenants',
  'profiles',
  'conversations',
  'messages',
  'knowledge_documents',
  'message_queue',
  'conversation_sessions',
  'ai_feedback',
  'system_metrics'
];

const REQUIRED_SQL_FUNCTIONS = [
  'claim_queue_item',
  'complete_queue_item',
  'calculate_ai_attribution',
  'search_knowledge_base',
  'get_training_data',
  'mark_feedback_processed'
];

console.log('🔍 POC Verification Script');
console.log('═'.repeat(70));

let errors = 0;
let warnings = 0;

// Check files
console.log('\n📁 Checking Files...\n');

REQUIRED_FILES.forEach(file => {
  const filePath = path.join(__dirname, file.path);
  
  if (!fs.existsSync(filePath)) {
    console.log(`❌ MISSING: ${file.path} (${file.description})`);
    errors++;
    return;
  }
  
  const stats = fs.statSync(filePath);
  
  if (stats.size === 0) {
    console.log(`⚠️  EMPTY: ${file.path}`);
    warnings++;
    return;
  }
  
  // Validate JSON files
  if (file.type === 'json') {
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      JSON.parse(content);
      console.log(`✅ ${file.path} (${(stats.size / 1024).toFixed(1)} KB)`);
    } catch (e) {
      console.log(`❌ INVALID JSON: ${file.path} - ${e.message}`);
      errors++;
    }
  } else {
    console.log(`✅ ${file.path} (${(stats.size / 1024).toFixed(1)} KB)`);
  }
});

// Check package.json dependencies
console.log('\n📦 Checking Dependencies...\n');

try {
  const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  const deps = { ...packageJson.dependencies, ...packageJson.devDependencies };
  
  REQUIRED_DEPENDENCIES.forEach(dep => {
    if (deps[dep]) {
      console.log(`✅ ${dep} (${deps[dep]})`);
    } else {
      console.log(`❌ MISSING: ${dep}`);
      errors++;
    }
  });
} catch (e) {
  console.log(`❌ Cannot read package.json: ${e.message}`);
  errors++;
}

// Check SQL migrations
console.log('\n🗄️  Checking SQL Schema...\n');

const schemaFile = path.join(__dirname, 'supabase/migrations/001_create_tables.sql');
if (fs.existsSync(schemaFile)) {
  const schema = fs.readFileSync(schemaFile, 'utf8');
  
  REQUIRED_SQL_TABLES.forEach(table => {
    if (schema.includes(`CREATE TABLE ${table}`) || schema.includes(`CREATE TABLE IF NOT EXISTS ${table}`)) {
      console.log(`✅ Table: ${table}`);
    } else {
      console.log(`❌ MISSING TABLE: ${table}`);
      errors++;
    }
  });
} else {
  console.log('❌ Schema file not found');
  errors++;
}

// Check SQL functions
console.log('\n⚙️  Checking SQL Functions...\n');

const functionsFile = path.join(__dirname, 'supabase/migrations/003_create_functions.sql');
if (fs.existsSync(functionsFile)) {
  const functions = fs.readFileSync(functionsFile, 'utf8');
  
  REQUIRED_SQL_FUNCTIONS.forEach(func => {
    if (functions.includes(`CREATE OR REPLACE FUNCTION ${func}`)) {
      console.log(`✅ Function: ${func}()`);
    } else {
      console.log(`❌ MISSING FUNCTION: ${func}()`);
      errors++;
    }
  });
} else {
  console.log('❌ Functions file not found');
  errors++;
}

// Check n8n workflows
console.log('\n🔄 Checking n8n Workflows...\n');

const ragWorkflow = path.join(__dirname, 'n8n/workflows/rag_message_processor.json');
if (fs.existsSync(ragWorkflow)) {
  try {
    const workflow = JSON.parse(fs.readFileSync(ragWorkflow, 'utf8'));
    const nodeCount = workflow.nodes ? workflow.nodes.length : 0;
    console.log(`✅ RAG Message Processor (${nodeCount} nodes)`);
  } catch (e) {
    console.log(`❌ Invalid RAG workflow: ${e.message}`);
    errors++;
  }
} else {
  console.log('❌ RAG workflow not found');
  errors++;
}

const feedbackWorkflow = path.join(__dirname, 'n8n/workflows/feedback_aggregator.json');
if (fs.existsSync(feedbackWorkflow)) {
  try {
    const workflow = JSON.parse(fs.readFileSync(feedbackWorkflow, 'utf8'));
    const nodeCount = workflow.nodes ? workflow.nodes.length : 0;
    console.log(`✅ Feedback Aggregator (${nodeCount} nodes)`);
  } catch (e) {
    console.log(`❌ Invalid feedback workflow: ${e.message}`);
    errors++;
  }
} else {
  console.log('❌ Feedback workflow not found');
  errors++;
}

// Summary
console.log('\n' + '═'.repeat(70));
console.log('📊 Verification Summary');
console.log('═'.repeat(70));

const totalChecks = REQUIRED_FILES.length + REQUIRED_DEPENDENCIES.length + 
                    REQUIRED_SQL_TABLES.length + REQUIRED_SQL_FUNCTIONS.length + 2;

console.log(`Total Checks: ${totalChecks}`);
console.log(`Errors: ${errors}`);
console.log(`Warnings: ${warnings}`);

if (errors === 0 && warnings === 0) {
  console.log('\n✅ POC is complete and ready to run!');
  console.log('\nNext steps:');
  console.log('1. cp .env.example .env');
  console.log('2. Edit .env with your credentials');
  console.log('3. npm install');
  console.log('4. supabase start && supabase db reset');
  console.log('5. npm run seed');
  console.log('6. npm test');
  process.exit(0);
} else if (errors === 0) {
  console.log('\n⚠️  POC is complete but has some warnings');
  process.exit(0);
} else {
  console.log('\n❌ POC has errors that need to be fixed');
  process.exit(1);
}

