# 🧪 Testing Guide

Comprehensive testing scenarios for the WATI RAG POC.

## Quick Test Commands

```bash
# Test RAG retrieval
npm run test:rag

# Simulate WhatsApp message
npm test

# Custom message
node tests/simulate_whatsapp.js --message "Your question here"

# Verify knowledge base
node scripts/seed_knowledge_base.js --verify
```

## Test Scenarios

### Scenario 1: Basic FAQ Query

**Test**: Ask about class schedules

```bash
node tests/simulate_whatsapp.js --message "What are your class times?"
```

**Expected Result**:
- ✅ Webhook processed successfully
- ✅ AI retrieves "Class Schedule" document
- ✅ Response includes specific times
- ✅ Confidence > 80%

**Verify**:
```sql
SELECT content, ai_confidence 
FROM messages 
WHERE is_ai_generated = true 
ORDER BY created_at DESC 
LIMIT 1;
```

---

### Scenario 2: Pricing Question

**Test**: Ask about costs

```bash
node tests/simulate_whatsapp.js --message "How much does it cost?"
```

**Expected Result**:
- ✅ Retrieves "Pricing Information" document
- ✅ Response includes specific prices
- ✅ Mentions trial class option
- ✅ Includes call-to-action

---

### Scenario 3: Booking Intent

**Test**: Express interest in booking

```bash
node tests/simulate_whatsapp.js --message "I want to book a trial class for my daughter"
```

**Expected Result**:
- ✅ Retrieves "Trial Class Booking Process" document
- ✅ Response asks for details (name, age, date)
- ✅ Mentions $25 trial fee
- ✅ High confidence (>85%)

**Mark as Conversion**:
```sql
-- Simulate conversion
UPDATE conversation_sessions
SET 
  conversion_occurred = true,
  conversion_type = 'trial_booking',
  conversion_value = 25.00,
  session_end = NOW()
WHERE conversation_id = (
  SELECT id FROM conversations 
  ORDER BY created_at DESC 
  LIMIT 1
);
```

---

### Scenario 4: Multiple Questions (Conversation Flow)

**Test**: Simulate a realistic conversation

```bash
# Question 1
node tests/simulate_whatsapp.js \
  --phone "+1111111111" \
  --name "Sarah Johnson" \
  --message "Hi, I'm interested in swimming classes"

# Wait 5 seconds

# Question 2
node tests/simulate_whatsapp.js \
  --phone "+1111111111" \
  --name "Sarah Johnson" \
  --message "What are your prices?"

# Wait 5 seconds

# Question 3
node tests/simulate_whatsapp.js \
  --phone "+1111111111" \
  --name "Sarah Johnson" \
  --message "I'd like to book a trial class"
```

**Expected Result**:
- ✅ All messages in same conversation
- ✅ Context maintained across messages
- ✅ Progressive engagement
- ✅ Final message triggers booking flow

**Verify Conversation**:
```sql
SELECT 
  m.direction,
  m.content,
  m.ai_confidence,
  m.created_at
FROM messages m
JOIN conversations c ON c.id = m.conversation_id
WHERE c.parent_phone = '+1111111111'
ORDER BY m.created_at;
```

---

### Scenario 5: Edge Cases

#### 5a. Ambiguous Question

```bash
node tests/simulate_whatsapp.js --message "Tell me more"
```

**Expected Result**:
- ⚠️ Lower confidence (<70%)
- ⚠️ May fail quality check
- ⚠️ Requires human review

#### 5b. Out of Scope Question

```bash
node tests/simulate_whatsapp.js --message "What's the weather today?"
```

**Expected Result**:
- ⚠️ No relevant documents found
- ⚠️ Low similarity scores
- ⚠️ Generic response or failure

#### 5c. Very Long Message

```bash
node tests/simulate_whatsapp.js --message "$(printf 'Hello %.0s' {1..100})"
```

**Expected Result**:
- ✅ Message processed
- ✅ Embedding generated
- ⚠️ May hit token limits

---

### Scenario 6: RAG Performance Testing

**Test**: Verify document retrieval accuracy

```bash
npm run test:rag
```

**Expected Results**:
- ✅ All test queries return results
- ✅ Average similarity > 70%
- ✅ Correct document types retrieved
- ✅ No errors or timeouts

**Sample Output**:
```
📊 Test Summary
Total Queries: 7
Successful: 7 (100.0%)
Avg Documents Found: 3.0
Avg Similarity: 82.3%
```

---

### Scenario 7: Concurrent Messages

**Test**: Simulate multiple parents messaging simultaneously

```bash
# Terminal 1
node tests/simulate_whatsapp.js --phone "+1111111111" --message "What are your hours?"

# Terminal 2 (immediately)
node tests/simulate_whatsapp.js --phone "+2222222222" --message "How much does it cost?"

# Terminal 3 (immediately)
node tests/simulate_whatsapp.js --phone "+3333333333" --message "I want to book a class"
```

**Expected Result**:
- ✅ All messages processed
- ✅ No duplicate processing
- ✅ Correct conversation isolation
- ✅ Queue handles concurrency

**Verify Queue**:
```sql
SELECT 
  status,
  COUNT(*) as count
FROM message_queue
WHERE created_at > NOW() - INTERVAL '5 minutes'
GROUP BY status;
```

---

### Scenario 8: Feedback Loop Testing

**Test**: Verify feedback collection

```sql
-- Check feedback records
SELECT 
  user_message,
  ai_confidence,
  conversion_occurred,
  attribution_score
FROM ai_feedback
ORDER BY created_at DESC
LIMIT 10;
```

**Expected Result**:
- ✅ Feedback record for each AI response
- ✅ Retrieved docs array populated
- ✅ Confidence scores recorded
- ✅ Conversion tracking works

**Test Attribution Calculation**:
```sql
SELECT calculate_ai_attribution(
  (SELECT id FROM conversations ORDER BY created_at DESC LIMIT 1)
);
```

---

### Scenario 9: n8n Workflow Testing

**Test**: Manual workflow execution

1. Open n8n: http://localhost:5678
2. Open "RAG Message Processor" workflow
3. Click "Execute Workflow"
4. Check execution log

**Expected Result**:
- ✅ All nodes execute successfully
- ✅ No errors in execution log
- ✅ Message processed end-to-end
- ✅ Response sent to WATI (or logged)

---

### Scenario 10: Performance Benchmarking

**Test**: Measure system performance

```bash
# Run 10 messages and measure time
time for i in {1..10}; do
  node tests/simulate_whatsapp.js --no-wait &
done
wait
```

**Metrics to Check**:
```sql
-- Average processing time
SELECT 
  AVG(EXTRACT(EPOCH FROM (completed_at - created_at))) as avg_seconds
FROM message_queue
WHERE status = 'completed'
  AND created_at > NOW() - INTERVAL '1 hour';

-- P95 latency
SELECT 
  PERCENTILE_CONT(0.95) WITHIN GROUP (
    ORDER BY EXTRACT(EPOCH FROM (completed_at - created_at))
  ) as p95_seconds
FROM message_queue
WHERE status = 'completed'
  AND created_at > NOW() - INTERVAL '1 hour';
```

**Expected Performance**:
- ✅ Average processing time < 5 seconds
- ✅ P95 latency < 10 seconds
- ✅ No failed messages
- ✅ Queue clears within 1 minute

---

## Automated Test Suite

Create `tests/run_all_tests.sh`:

```bash
#!/bin/bash

echo "🧪 Running All Tests"
echo "===================="

# Test 1: Knowledge Base
echo -e "\n1️⃣ Testing Knowledge Base..."
npm run test:rag -- --status

# Test 2: Basic Message
echo -e "\n2️⃣ Testing Basic Message..."
node tests/simulate_whatsapp.js --message "What are your class times?" --no-wait

# Test 3: Pricing
echo -e "\n3️⃣ Testing Pricing Query..."
node tests/simulate_whatsapp.js --message "How much does it cost?" --no-wait

# Test 4: Booking Intent
echo -e "\n4️⃣ Testing Booking Intent..."
node tests/simulate_whatsapp.js --message "I want to book a trial class" --no-wait

echo -e "\n✅ All tests completed!"
```

Run with:
```bash
chmod +x tests/run_all_tests.sh
./tests/run_all_tests.sh
```

---

## Monitoring Queries

### Real-time Dashboard

```sql
-- Active conversations
SELECT COUNT(*) as active_conversations
FROM conversations
WHERE status = 'active'
  AND last_message_at > NOW() - INTERVAL '1 hour';

-- Messages today
SELECT 
  direction,
  COUNT(*) as count
FROM messages
WHERE created_at > CURRENT_DATE
GROUP BY direction;

-- AI performance today
SELECT 
  AVG(ai_confidence) as avg_confidence,
  COUNT(*) FILTER (WHERE ai_confidence >= 0.8) as high_confidence_count,
  COUNT(*) as total_ai_messages
FROM messages
WHERE is_ai_generated = true
  AND created_at > CURRENT_DATE;

-- Queue health
SELECT 
  status,
  COUNT(*) as count,
  MAX(created_at) as latest
FROM message_queue
GROUP BY status;
```

---

## Troubleshooting Tests

### Test Fails: "No embedding found"

**Solution**:
```bash
npm run seed
```

### Test Fails: "Connection refused"

**Solution**:
```bash
# Check Supabase is running
supabase status

# Restart if needed
supabase stop
supabase start
```

### Test Fails: "OpenAI rate limit"

**Solution**:
- Wait 60 seconds
- Or use GPT-3.5 instead of GPT-4
- Or upgrade OpenAI plan

### Test Fails: "n8n workflow not found"

**Solution**:
1. Check n8n is running: http://localhost:5678
2. Import workflows from `n8n/workflows/`
3. Activate workflows

---

## Success Criteria

A successful POC should demonstrate:

- ✅ **RAG Accuracy**: >80% similarity on test queries
- ✅ **Response Quality**: >85% AI confidence on clear questions
- ✅ **Performance**: <5s average processing time
- ✅ **Reliability**: 100% message processing (no lost messages)
- ✅ **Scalability**: Handle 10+ concurrent messages
- ✅ **Feedback Loop**: Correctly track conversions and attribution

---

**Happy Testing!** 🎉

