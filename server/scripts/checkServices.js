import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { v2 as cloudinary } from 'cloudinary';
import Razorpay from 'razorpay';
import { GoogleGenAI } from '@google/genai';
import { RoomServiceClient } from 'livekit-server-sdk';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const SECRET_KEYS = [
  'MONGODB_URI',
  'MONGODB_URI_TEST',
  'JWT_SECRET',
  'ADMIN_PASSWORD',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  'BREVO_API_KEY',
  'GEMINI_API_KEY',
  'LIVEKIT_API_KEY',
  'LIVEKIT_API_SECRET',
];

function sanitize(text) {
  let output = String(text || 'Unknown error');
  for (const key of SECRET_KEYS) {
    const val = process.env[key];
    if (val && val.length >= 6) {
      output = output.split(val).join('[REDACTED]');
    }
  }
  return output.replace(/[\r\n]+/g, ' ').slice(0, 260);
}

function getReason(err) {
  if (!err) return 'Unknown error';
  if (typeof err === 'string') return sanitize(err);
  if (err.error?.description) return sanitize(err.error.description);
  if (err.error?.message) return sanitize(err.error.message);
  if (err.message) return sanitize(err.message);
  return sanitize(JSON.stringify(err));
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms);
    }),
  ]);
}

async function runCheck(name, fn) {
  const start = Date.now();
  try {
    const detail = await withTimeout(fn(), 15000, name);
    const ms = Date.now() - start;
    console.log(`PASS  ${name} (${ms}ms) — ${sanitize(detail)}`);
    return true;
  } catch (err) {
    const ms = Date.now() - start;
    console.log(`FAIL  ${name} (${ms}ms) — ${getReason(err)}`);
    return false;
  }
}

async function checkMongo() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  const db = mongoose.connection.db;
  const colName = '__learnnest_tx_check';
  const col = db.collection(colName);

  // Ensure collection exists before starting multi-document transaction
  await db.createCollection(colName).catch(() => {});

  const session = await mongoose.startSession();
  try {
    const markerId = new mongoose.Types.ObjectId();
    await session.withTransaction(async () => {
      await col.insertOne({ _id: markerId, check: true }, { session });
      const found = await col.findOne({ _id: markerId }, { session });
      if (!found) throw new Error('Inserted document not visible inside transaction');
      // Abort-like cleanup inside same tx: delete immediately
      await col.deleteOne({ _id: markerId }, { session });
    });
    return 'Connected and transaction commit succeeded';
  } finally {
    await session.endSession();
    await col.drop().catch(() => {});
    await mongoose.disconnect();
  }
}

async function checkCloudinary() {
  const cloud_name = process.env.CLOUDINARY_CLOUD_NAME;
  const api_key = process.env.CLOUDINARY_API_KEY;
  const api_secret = process.env.CLOUDINARY_API_SECRET;
  if (!cloud_name || !api_key || !api_secret) {
    throw new Error('Cloudinary env variables are incomplete');
  }

  cloudinary.config({ cloud_name, api_key, api_secret, secure: true });
  const ping = await cloudinary.api.ping();
  if (ping?.status !== 'ok') {
    throw new Error(`Unexpected ping status: ${ping?.status}`);
  }

  const tinyPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const publicId = `learnnest/checks/chk_${Date.now()}`;
  const uploaded = await cloudinary.uploader.upload(tinyPng, {
    public_id: publicId,
    resource_type: 'image',
    type: 'upload',
  });

  try {
    if (!uploaded?.public_id) {
      throw new Error('Upload succeeded without public_id');
    }
  } finally {
    const destroyed = await cloudinary.uploader.destroy(uploaded.public_id, {
      resource_type: 'image',
      type: 'upload',
    });
    if (destroyed?.result !== 'ok') {
      throw new Error(`Cleanup delete failed (${destroyed?.result || 'unknown'})`);
    }
  }

  return 'Ping, upload, and delete succeeded';
}

async function checkRazorpay() {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;
  if (!key_id || !key_secret) {
    throw new Error('Razorpay env variables are incomplete');
  }

  const client = new Razorpay({ key_id, key_secret });
  const order = await client.orders.create({
    amount: 100, // 1 INR in paise (test mode)
    currency: 'INR',
    receipt: `ln_chk_${Date.now()}`,
    notes: { purpose: 'service_health_check' },
  });
  if (!order?.id) {
    throw new Error('Order created without ID');
  }
  return `Test order created (${order.status}, ${order.amount} paise)`;
}

async function checkBrevo() {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) throw new Error('BREVO_API_KEY is not set');

  const response = await fetch('https://api.brevo.com/v3/account', {
    method: 'GET',
    headers: {
      'api-key': apiKey,
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(`HTTP ${response.status}: ${body.message || response.statusText}`);
  }

  const account = await response.json();
  const planCount = Array.isArray(account.plan) ? account.plan.length : 0;
  return `Account verified (${planCount} plan entry)`;
}

async function checkGemini() {
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  if (!apiKey) throw new Error('GEMINI_API_KEY is not set');

  const ai = new GoogleGenAI({ apiKey });
  const result = await ai.models.generateContent({
    model,
    contents: 'Reply with the single word OK.',
    config: {
      httpOptions: { timeout: 14000 },
    },
  });
  const text = (result?.text || '').trim();
  if (!text) {
    throw new Error(`Empty response from model ${model}`);
  }
  return `Model ${model} responded`;
}

async function checkLiveKit() {
  const rawUrl = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!rawUrl || !apiKey || !apiSecret) {
    throw new Error('LiveKit env variables are incomplete');
  }

  const host = rawUrl.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
  const roomClient = new RoomServiceClient(host, apiKey, apiSecret);
  const rooms = await roomClient.listRooms();
  return `Room list succeeded (${rooms.length} active room${rooms.length === 1 ? '' : 's'})`;
}

async function main() {
  console.log('LearnNest external service checks');
  console.log('---------------------------------');

  const results = [
    await runCheck('MongoDB (connect + transaction)', checkMongo),
    await runCheck('Cloudinary (ping + upload + delete)', checkCloudinary),
    await runCheck('Razorpay (test order)', checkRazorpay),
    await runCheck('Brevo (account check)', checkBrevo),
    await runCheck('Gemini (tiny request)', checkGemini),
    await runCheck('LiveKit (list rooms)', checkLiveKit),
  ];

  const passed = results.filter(Boolean).length;
  console.log('---------------------------------');
  console.log(`Summary: ${passed}/${results.length} passed`);

  if (passed !== results.length) {
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal error in checkServices:', getReason(err));
  process.exit(1);
});
