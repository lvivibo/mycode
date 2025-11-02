#!/usr/bin/env node

/**
 * WhatsApp Message Simulator
 * Simulates WATI webhook calls to test the system without real WhatsApp
 */

require('dotenv').config();

const EDGE_FUNCTION_URL = process.env.EDGE_FUNCTION_URL || 'http://localhost:54321/functions/v1/wati-webhook';

// Sample messages for testing
const SAMPLE_MESSAGES = [
  "Hi, I'm interested in swimming classes for my 6-year-old daughter.",
  "What are your class schedules?",
  "How much does it cost?",
  "I want to book a trial class",
  "What should my child bring to the first class?",
  "Do you have classes on weekends?",
  "Is there a family discount?",
  "What's the cancellation policy?",
  "My son is 4 years old and afraid of water. Do you have special classes?",
  "Can I get a refund if we cancel?"
];

/**
 * Generate a mock WATI webhook payload
 */
function generateWATIPayload(message, phoneNumber = '+1234567890', senderName = 'Test Parent') {
  return {
    eventType: 'message',
    messageId: `msg_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    conversationId: `conv_${phoneNumber.replace('+', '')}`,
    from: phoneNumber,
    text: message,
    timestamp: Date.now(),
    waId: phoneNumber.replace('+', ''),
    senderName: senderName
  };
}

/**
 * Send simulated webhook to Edge Function
 */
async function sendWebhook(payload) {
  try {
    console.log('\n📤 Sending webhook...');
    console.log('Message:', payload.text);
    console.log('From:', payload.senderName, `(${payload.from})`);
    
    const response = await fetch(EDGE_FUNCTION_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // Skip signature verification for testing
      },
      body: JSON.stringify(payload)
    });

    const data = await response.json();
    
    if (response.ok) {
      console.log('✅ Webhook processed successfully');
      console.log('Message ID:', data.message_id);
      console.log('Conversation ID:', data.conversation_id);
      return data;
    } else {
      console.error('❌ Webhook failed:', data.error);
      return null;
    }
  } catch (error) {
    console.error('❌ Error sending webhook:', error.message);
    return null;
  }
}

/**
 * Wait for AI response
 */
async function waitForResponse(conversationId, timeoutMs = 30000) {
  const { createClient } = require('@supabase/supabase-js');
  
  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );

  console.log('\n⏳ Waiting for AI response...');
  
  const startTime = Date.now();
  
  while (Date.now() - startTime < timeoutMs) {
    const { data: messages, error } = await supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .eq('is_ai_generated', true)
      .order('created_at', { ascending: false })
      .limit(1);

    if (error) {
      console.error('Error checking for response:', error);
      break;
    }

    if (messages && messages.length > 0) {
      const aiMessage = messages[0];
      console.log('\n🤖 AI Response:');
      console.log('─'.repeat(60));
      console.log(aiMessage.content);
      console.log('─'.repeat(60));
      console.log(`Confidence: ${(aiMessage.ai_confidence * 100).toFixed(1)}%`);
      console.log(`Generated at: ${new Date(aiMessage.created_at).toLocaleString()}`);
      return aiMessage;
    }

    // Wait 1 second before checking again
    await new Promise(resolve => setTimeout(resolve, 1000));
  }

  console.log('⏱️ Timeout waiting for AI response');
  return null;
}

/**
 * Main function
 */
async function main() {
  const args = process.argv.slice(2);
  
  // Parse command line arguments
  let message = null;
  let phoneNumber = '+1234567890';
  let senderName = 'Test Parent';
  let waitForAI = true;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--message' && args[i + 1]) {
      message = args[i + 1];
      i++;
    } else if (args[i] === '--phone' && args[i + 1]) {
      phoneNumber = args[i + 1];
      i++;
    } else if (args[i] === '--name' && args[i + 1]) {
      senderName = args[i + 1];
      i++;
    } else if (args[i] === '--no-wait') {
      waitForAI = false;
    } else if (args[i] === '--help') {
      console.log(`
WhatsApp Message Simulator

Usage:
  node simulate_whatsapp.js [options]

Options:
  --message <text>    Custom message to send
  --phone <number>    Phone number (default: +1234567890)
  --name <name>       Sender name (default: Test Parent)
  --no-wait           Don't wait for AI response
  --help              Show this help message

Examples:
  node simulate_whatsapp.js
  node simulate_whatsapp.js --message "What are your prices?"
  node simulate_whatsapp.js --phone "+9876543210" --name "John Doe"
      `);
      return;
    }
  }

  // Use random sample message if none provided
  if (!message) {
    message = SAMPLE_MESSAGES[Math.floor(Math.random() * SAMPLE_MESSAGES.length)];
  }

  console.log('🏊 WATI WhatsApp Message Simulator');
  console.log('═'.repeat(60));
  
  // Generate and send webhook
  const payload = generateWATIPayload(message, phoneNumber, senderName);
  const result = await sendWebhook(payload);

  if (!result) {
    console.log('\n❌ Failed to send webhook');
    process.exit(1);
  }

  // Wait for AI response if requested
  if (waitForAI) {
    await waitForResponse(result.conversation_id);
  }

  console.log('\n✨ Simulation complete!');
  console.log('\n💡 Tip: Check Supabase dashboard to see all data');
  console.log('   Tables: conversations, messages, message_queue, ai_feedback');
}

// Run if called directly
if (require.main === module) {
  main().catch(console.error);
}

module.exports = { generateWATIPayload, sendWebhook, waitForResponse };

