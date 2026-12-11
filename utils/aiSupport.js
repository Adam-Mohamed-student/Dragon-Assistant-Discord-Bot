// utils/aiSupport.js
const { EmbedBuilder, PermissionsBitField } = require('discord.js');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

// Configuration
const AI_CONFIG = {
    // OpenRouter (FREE)
    provider: 'openrouter',
    apiKey: process.env.OPENROUTER_API_KEY || 'YOUR_OPENROUTER_API_KEY',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'google/gemini-2.0-flash-lite-preview-02-05:free', // FREE model
    // Alternative free models: 'microsoft/phi-3-mini-128k-instruct:free', 'google/gemini-2.0-flash-lite-preview-02-05:free'
};

// Channel IDs for knowledge base
const KNOWLEDGE_CHANNELS = {
    STOCK: process.env.KNOWLEDGE_STOCK_CHANNEL_ID || '',
    PAYMENT: process.env.KNOWLEDGE_PAYMENT_CHANNEL_ID || '',
    TICKET_CATEGORY: process.env.KNOWLEDGE_TICKET_CATEGORY_ID || '',
    RULES: process.env.KNOWLEDGE_RULES_CHANNEL_ID || '',
    ABOUT: process.env.KNOWLEDGE_ABOUT_CHANNEL_ID || ''
};

// Owner and roles
const OWNER_ID = process.env.OWNER_ID || '';
const OWNER_ROLE_ID = process.env.OWNER_ROLE_ID || '';
const EXCHANGER_ROLE_ID = process.env.EXCHANGER_ROLE_ID || '';

// Data storage
let knowledgeBase = {
    stock: [],
    paymentMethods: [],
    rules: [],
    about: [],
    lastUpdated: null
};

let pendingStockRequests = new Map(); // Store pending stock requests

// Load knowledge from channels
async function updateKnowledgeBase(client) {
    console.log('Updating knowledge base from channels...');
    
    try {
        // Get stock channel
        const stockChannel = await client.channels.fetch(KNOWLEDGE_CHANNELS.STOCK).catch(() => null);
        if (stockChannel) {
            const messages = await stockChannel.messages.fetch({ limit: 50 });
            knowledgeBase.stock = messages.map(m => ({
                content: m.content,
                author: m.author.tag,
                timestamp: m.createdAt
            }));
            console.log(`Loaded ${knowledgeBase.stock.length} stock messages`);
        }

        // Get payment info channel
        const paymentChannel = await client.channels.fetch(KNOWLEDGE_CHANNELS.PAYMENT).catch(() => null);
        if (paymentChannel) {
            const messages = await paymentChannel.messages.fetch({ limit: 30 });
            knowledgeBase.paymentMethods = messages.map(m => m.content);
            console.log(`Loaded payment info`);
        }

        // Get rules channel
        const rulesChannel = await client.channels.fetch(KNOWLEDGE_CHANNELS.RULES).catch(() => null);
        if (rulesChannel) {
            const messages = await rulesChannel.messages.fetch({ limit: 30 });
            knowledgeBase.rules = messages.map(m => m.content);
            console.log(`Loaded rules`);
        }

        // Get about channel
        const aboutChannel = await client.channels.fetch(KNOWLEDGE_CHANNELS.ABOUT).catch(() => null);
        if (aboutChannel) {
            const messages = await aboutChannel.messages.fetch({ limit: 30 });
            knowledgeBase.about = messages.map(m => m.content);
            console.log(`Loaded about info`);
        }

        knowledgeBase.lastUpdated = new Date();
        console.log('Knowledge base updated successfully');
        
    } catch (error) {
        console.error('Error updating knowledge base:', error);
    }
}

// Get formatted knowledge for AI
function getFormattedKnowledge() {
    return `
# DragonSky Knowledge Base

## Stock Information (from #stock channel):
${knowledgeBase.stock.map(m => `- ${m.content}`).join('\n')}

## Payment Methods (from #payment-info channel):
${knowledgeBase.paymentMethods.map(p => `- ${p}`).join('\n')}

## Server Rules:
${knowledgeBase.rules.map(r => `- ${r}`).join('\n')}

## About DragonSky:
${knowledgeBase.about.map(a => `- ${a}`).join('\n')}

## Important Info:
- Owner ID: ${OWNER_ID}
- Owner Role: <@&${OWNER_ROLE_ID}>
- Exchanger Role: <@&${EXCHANGER_ROLE_ID}>
`;
}

// Conversation context per channel
const channelContexts = new Map();

function getChannelContext(channelId) {
    if (!channelContexts.has(channelId)) {
        channelContexts.set(channelId, []);
    }
    return channelContexts.get(channelId);
}

function addToContext(channelId, role, content) {
    const context = getChannelContext(channelId);
    context.push({ role, content });
    if (context.length > 30) {
        context.splice(0, context.length - 30);
    }
}

// Check if user has permission to vouch
async function checkVouchPermission(client, userId, guildId) {
    try {
        const guild = await client.guilds.fetch(guildId);
        const member = await guild.members.fetch(userId);
        // Check if member can send messages in #reviews channel
        const reviewsChannel = guild.channels.cache.find(c => c.name === 'reviews' || c.name === 'vouches');
        if (reviewsChannel) {
            const perms = reviewsChannel.permissionsFor(member);
            return perms.has(PermissionsBitField.Flags.SendMessages);
        }
        return true;
    } catch {
        return true;
    }
}

// Stock check function
async function checkStock(productName) {
    const stockItems = knowledgeBase.stock.filter(m => 
        m.content.toLowerCase().includes(productName.toLowerCase())
    );
    return stockItems.length > 0 ? stockItems : null;
}

// Get product price from stock channel
function getProductPrice(productName) {
    for (const msg of knowledgeBase.stock) {
        if (msg.content.toLowerCase().includes(productName.toLowerCase())) {
            const priceMatch = msg.content.match(/\$?([\d.]+)\s*(€|USD|EUR|$)/i);
            if (priceMatch) {
                return `${priceMatch[1]}${priceMatch[2] || '€'}`;
            }
        }
    }
    return null;
}

// Get payment addresses
function getPaymentAddresses() {
    const addresses = {
        ltc: process.env.WALLET_LTC || '',
        solana: process.env.WALLET_SOLANA || '',
        usdt: process.env.WALLET_USDT || '',
        usdc: process.env.WALLET_USDC || ''
    };
    return addresses;
}

// Get AI response with OpenRouter
async function getAIResponse(userMessage, channelId, userTag, client) {
    try {
        const context = getChannelContext(channelId);
        const knowledge = getFormattedKnowledge();
        
        const messages = [
            {
                role: 'system',
                content: `You are DragonSupport AI, a helpful assistant for DragonSky server.
                Your role is to help customers with their issues, provide information, and escalate when needed.
                
                ## Rules:
                1. Be polite, professional, and helpful
                2. Use the knowledge base below for accurate information
                3. If a user asks about stock, check the stock information and respond accordingly
                4. If the user says "I can't vouch" or similar, inform them you'll notify staff
                5. For payment inquiries, provide the appropriate payment addresses
                6. If you're unsure about something, say you'll escalate to staff
                
                ## Knowledge Base:
                ${knowledge}
                
                ## Current User: ${userTag}
                ## Current Time: ${new Date().toLocaleString()}
                
                Important: You have access to real-time stock information from the #stock channel.
                If a user asks about stock, check the stock list and respond with what's available.
                If stock is available, provide the price if mentioned.
                If stock is unavailable, tell them to wait for restock.`
            },
            ...context,
            {
                role: 'user',
                content: userMessage
            }
        ];

        const response = await axios.post(
            AI_CONFIG.endpoint,
            {
                model: AI_CONFIG.model,
                messages: messages,
                temperature: 0.7,
                max_tokens: 500,
            },
            {
                headers: {
                    'Authorization': `Bearer ${AI_CONFIG.apiKey}`,
                    'Content-Type': 'application/json',
                    'HTTP-Referer': 'https://discord.com',
                    'X-Title': 'DragonSky Support'
                }
            }
        );

        return response.data.choices[0].message.content;
        
    } catch (error) {
        console.error('AI Error:', error.response?.data || error.message);
        return null;
    }
}

// Check if message contains stock inquiry
function isStockInquiry(message) {
    const keywords = ['stock', 'in stock', 'available', 'is there', 'have any', 'got any'];
    return keywords.some(k => message.toLowerCase().includes(k));
}

// Check if message contains payment inquiry
function isPaymentInquiry(message) {
    const keywords = ['pay', 'payment', 'paypal', 'crypto', 'btc', 'ltc', 'usdt', 'buy', 'purchase'];
    return keywords.some(k => message.toLowerCase().includes(k));
}

// Extract product name from message
function extractProductName(message) {
    const commonProducts = ['nitro', 'netflix', 'spotify', 'youtube premium', 'crunchyroll', 'boost', 'slot'];
    for (const product of commonProducts) {
        if (message.toLowerCase().includes(product)) {
            return product;
        }
    }
    return null;
}

// Check if AI is enabled for a channel
const aiEnabledChannels = new Set();

function isAIEnabled(channelId) {
    return aiEnabledChannels.has(channelId);
}

function enableAI(channelId) {
    aiEnabledChannels.add(channelId);
}

function disableAI(channelId) {
    aiEnabledChannels.delete(channelId);
}

// Check if channel is a ticket
function isTicketChannel(channel) {
    const ticketKeywords = ['ticket', 'support', 'help', 'order', 'replace', 'claim'];
    const channelName = channel.name.toLowerCase();
    const categoryName = channel.parent?.name?.toLowerCase() || '';
    return ticketKeywords.some(k => channelName.includes(k) || categoryName.includes(k));
}

// Get escalation embed
function getEscalationEmbed(reason) {
    return new EmbedBuilder()
        .setColor(0xFFA500)
        .setTitle('Admin Review Required')
        .setDescription('A customer needs assistance that requires staff attention.')
        .addFields(
            { name: 'Reason', value: reason || 'The AI detected a complex issue or frustrated customer.', inline: false },
            { name: 'Action Required', value: 'An admin or moderator should review this conversation and assist the customer.', inline: false }
        )
        .setTimestamp();
}

// Get welcome embed for new ticket
function getWelcomeEmbed(userTag) {
    return new EmbedBuilder()
        .setColor(0x57F287)
        .setTitle('Welcome to DragonSky Support!')
        .setDescription(`Hello ${userTag}! I am DragonSupport AI, your virtual assistant.`)
        .addFields(
            { name: 'How can I help you?', value: 'You can ask me about:\n• Product availability (stock)\n• Prices and payments\n• Warranty and vouches\n• Slots and purchases\n• Server information', inline: false },
            { name: 'Tips:', value: '• I can check stock in real-time\n• For complex issues, I\'ll notify staff\n• I have all the latest info from our channels', inline: false }
        )
        .setFooter({ text: 'DragonSupport AI • Powered by OpenRouter' })
        .setTimestamp();
}

// Function to send DM to owner
async function notifyOwner(client, message) {
    try {
        const owner = await client.users.fetch(OWNER_ID);
        if (owner) {
            await owner.send(message);
        }
    } catch (error) {
        console.error('Error notifying owner:', error);
    }
}

// Function to ping staff roles
function getStaffPing() {
    return `<@&${OWNER_ROLE_ID}> <@&${EXCHANGER_ROLE_ID}>`;
}

module.exports = {
    AI_CONFIG,
    KNOWLEDGE_CHANNELS,
    OWNER_ID,
    OWNER_ROLE_ID,
    EXCHANGER_ROLE_ID,
    knowledgeBase,
    pendingStockRequests,
    updateKnowledgeBase,
    getFormattedKnowledge,
    getChannelContext,
    addToContext,
    checkVouchPermission,
    checkStock,
    getProductPrice,
    getPaymentAddresses,
    getAIResponse,
    isStockInquiry,
    isPaymentInquiry,
    extractProductName,
    isAIEnabled,
    enableAI,
    disableAI,
    isTicketChannel,
    getEscalationEmbed,
    getWelcomeEmbed,
    notifyOwner,
    getStaffPing
};