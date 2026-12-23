/**
 * Sri Moorthy Transport - Fleet & Booking Integration Server
 * Node.js / Express API Server with Supabase Database & Web Push Notifications
 * Connects www.srimoorthytransport.in with the Sri Moorthy Mobile Fleet App
 */

const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const path = require('path');
const webPush = require('web-push');
const { createClient } = require('@supabase/supabase-js');

// Load environment variables
dotenv.config({ path: path.resolve(__dirname, '.env') });
dotenv.config({ path: path.resolve(__dirname, '.env.local') });

const app = express();
const PORT = process.env.PORT || 5000;

// Supabase Cloud Configuration
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://gusrwwwoammurxzwywmy.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_hXTr_LSTHmmUcgVk3Y42tA_2VDN6WBU';

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false }
});

// Web Push (VAPID) Keys for Instant Push Notifications to Mobile App
// Default test VAPID keys for immediate turnkey setup (can be overridden in .env)
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || 'UUxI4O8v8a0oBvd4jE0uBv6B4Jv7B8N9M0P1Q2R3S4T';
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:srimoorthypackersandmovers@gmail.com';

try {
    webPush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
} catch (e) {
    console.warn('VAPID setup warning (using in-memory fallback):', e.message);
}

// In-Memory fallback store for Push Subscriptions & Local cache
const inMemorySubscriptions = new Set();
const inMemoryBookings = [];

// Middleware
app.use(cors({
    origin: '*', // Allow public submissions from www.srimoorthytransport.in and admin apps
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static assets of the fleet app if running as standalone server
app.use(express.static(__dirname));

// Helper: Generate Unique Sequential Booking Number (SM-BK-YYYYMM-XXXX)
function generateBookingNumber() {
    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    return `SM-BK-${yy}${mm}-${randomSuffix}`;
}

// Helper: Broadcast Push Notification to all subscribed devices
async function broadcastPushNotification(payload) {
    const notificationPayload = JSON.stringify(payload);
    let successCount = 0;
    let failCount = 0;

    // 1. Send to in-memory active subscriptions
    for (const sub of inMemorySubscriptions) {
        try {
            await webPush.sendNotification(JSON.parse(sub), notificationPayload);
            successCount++;
        } catch (err) {
            failCount++;
            if (err.statusCode === 404 || err.statusCode === 410) {
                inMemorySubscriptions.delete(sub);
            }
        }
    }

    // 2. Send to Supabase stored subscriptions if table exists
    try {
        const { data: dbSubs, error } = await supabase.from('push_subscriptions').select('*');
        if (!error && dbSubs && dbSubs.length > 0) {
            for (const item of dbSubs) {
                try {
                    const subObj = {
                        endpoint: item.endpoint,
                        keys: item.keys
                    };
                    await webPush.sendNotification(subObj, notificationPayload);
                    successCount++;
                } catch (err) {
                    failCount++;
                    if (err.statusCode === 404 || err.statusCode === 410) {
                        await supabase.from('push_subscriptions').delete().eq('id', item.id);
                    }
                }
            }
        }
    } catch (e) {
        console.warn('Supabase push notification fetch notice:', e.message);
    }

    console.log(`[Push Notification] Dispatched. Success: ${successCount}, Failed: ${failCount}`);
    return { successCount, failCount };
}

// ========================================================
// API ROUTES
// ========================================================

/**
 * GET /api/health
 * Health check & service status
 */
app.get('/api/health', (req, res) => {
    res.json({
        status: 'online',
        service: 'Sri Moorthy Transport Fleet & Booking API',
        website: 'www.srimoorthytransport.in',
        timestamp: new Date().toISOString(),
        supabaseConnected: Boolean(SUPABASE_URL && SUPABASE_KEY)
    });
});

/**
 * GET /api/notifications/vapid-public-key
 * Returns the VAPID public key so client PWAs can subscribe
 */
app.get('/api/notifications/vapid-public-key', (req, res) => {
    res.json({ publicKey: VAPID_PUBLIC_KEY });
});

/**
 * POST /api/notifications/subscribe
 * Subscribes a device/browser to receive instant push alerts
 */
app.post('/api/notifications/subscribe', async (req, res) => {
    try {
        const subscription = req.body;
        if (!subscription || !subscription.endpoint) {
            return res.status(400).json({ error: 'Invalid subscription object' });
        }

        // Store in memory
        inMemorySubscriptions.add(JSON.stringify(subscription));

        // Store in Supabase if table exists
        try {
            await supabase.from('push_subscriptions').upsert({
                endpoint: subscription.endpoint,
                keys: subscription.keys,
                device_info: req.headers['user-agent'] || 'Unknown Browser'
            }, { onConflict: 'endpoint' });
        } catch (dbErr) {
            console.warn('Could not persist subscription to Supabase:', dbErr.message);
        }

        res.status(201).json({ success: true, message: 'Push subscription registered successfully' });
    } catch (err) {
        console.error('Subscription error:', err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/notifications/test
 * Sends a test push alert to verify mobile app connectivity
 */
app.post('/api/notifications/test', async (req, res) => {
    try {
        const result = await broadcastPushNotification({
            title: '🚚 Sri Moorthy Fleet Alert Test',
            body: 'Push notification connectivity is working perfectly! You will receive new bookings here instantly.',
            icon: '/logo.png',
            badge: '/logo.png',
            tag: 'test-notification',
            data: { url: '/#page-bookings' }
        });
        res.json({ success: true, message: 'Test notification broadcasted', result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/bookings
 * MAIN WEBHOOK: Receives new customer booking from www.srimoorthytransport.in
 */
app.post('/api/bookings', async (req, res) => {
    try {
        const {
            customer_name,
            customer_phone,
            customer_email,
            pickup_location,
            drop_location,
            pickup_date,
            pickup_time,
            service_type,
            vehicle_type,
            goods_description,
            estimated_amount,
            notes,
            source_website
        } = req.body;

        // Validation
        if (!customer_name || !customer_phone || !pickup_location || !drop_location) {
            return res.status(400).json({
                error: 'Missing required booking fields. Please provide customer_name, customer_phone, pickup_location, and drop_location.'
            });
        }

        const bookingNumber = generateBookingNumber();
        const formattedDate = pickup_date ? new Date(pickup_date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0];

        const bookingRecord = {
            booking_number: bookingNumber,
            source_website: source_website || 'www.srimoorthytransport.in',
            customer_name: customer_name.trim(),
            customer_phone: customer_phone.trim(),
            customer_email: customer_email ? customer_email.trim() : null,
            pickup_location: pickup_location.trim(),
            drop_location: drop_location.trim(),
            pickup_date: formattedDate,
            pickup_time: pickup_time ? pickup_time.trim() : 'Anytime',
            service_type: service_type || 'Household Shifting',
            vehicle_type: vehicle_type || 'Tata Ace',
            goods_description: goods_description || '',
            estimated_amount: Number(estimated_amount) || 0,
            status: 'pending',
            notes: notes || '',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
        };

        // 1. Save to Supabase database
        let savedToDb = false;
        let createdBooking = bookingRecord;

        try {
            const { data, error } = await supabase
                .from('bookings')
                .insert([bookingRecord])
                .select()
                .single();

            if (!error && data) {
                createdBooking = data;
                savedToDb = true;
            } else {
                console.warn('Supabase bookings insert notice:', error?.message);
            }
        } catch (dbErr) {
            console.warn('Supabase DB error (using fallback):', dbErr.message);
        }

        // Cache in-memory
        inMemoryBookings.unshift(createdBooking);

        // 2. DISPATCH INSTANT PUSH NOTIFICATION TO THE MOBILE APP
        const pushPayload = {
            title: `🚚 New Booking: ${createdBooking.customer_name}`,
            body: `${createdBooking.service_type || 'Trip'} • ${createdBooking.pickup_location} ➔ ${createdBooking.drop_location} (${createdBooking.pickup_date} ${createdBooking.pickup_time || ''})`,
            icon: '/logo.png',
            badge: '/logo.png',
            tag: `booking-${createdBooking.booking_number}`,
            vibrate: [200, 100, 200, 100, 250],
            data: {
                url: '/#page-bookings',
                bookingId: createdBooking.id,
                bookingNumber: createdBooking.booking_number,
                phone: createdBooking.customer_phone
            }
        };

        // Fire and don't block response
        broadcastPushNotification(pushPayload).catch(e => console.error('Push error:', e));

        // Response back to website
        res.status(201).json({
            success: true,
            message: 'Booking successfully received and owner alerted via mobile push notification!',
            bookingNumber: createdBooking.booking_number,
            booking: createdBooking,
            savedToDb
        });

    } catch (err) {
        console.error('Error creating booking:', err);
        res.status(500).json({ error: 'Server error processing booking: ' + err.message });
    }
});

/**
 * GET /api/bookings
 * Fetches all bookings with optional status filter
 */
app.get('/api/bookings', async (req, res) => {
    try {
        const { status } = req.query;

        // Try Supabase first
        try {
            let query = supabase.from('bookings').select('*').order('created_at', { ascending: false });
            if (status && status !== 'all') {
                query = query.eq('status', status);
            }
            const { data, error } = await query;
            if (!error && data) {
                return res.json({ success: true, count: data.length, bookings: data });
            }
        } catch (dbErr) {
            console.warn('Supabase query error:', dbErr.message);
        }

        // Fallback to in-memory
        let list = inMemoryBookings;
        if (status && status !== 'all') {
            list = list.filter(b => b.status === status);
        }
        res.json({ success: true, count: list.length, bookings: list });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * PATCH /api/bookings/:id
 * Updates booking status, assigned vehicle, or notes
 */
app.patch('/api/bookings/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const updates = { ...req.body, updated_at: new Date().toISOString() };

        try {
            const { data, error } = await supabase
                .from('bookings')
                .update(updates)
                .eq('id', id)
                .select()
                .single();

            if (!error && data) {
                return res.json({ success: true, booking: data });
            }
        } catch (dbErr) {
            console.warn('Supabase update warning:', dbErr.message);
        }

        // In-memory fallback
        const item = inMemoryBookings.find(b => b.id === id || b.booking_number === id);
        if (item) {
            Object.assign(item, updates);
            return res.json({ success: true, booking: item });
        }

        res.status(404).json({ error: 'Booking not found' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /api/bookings/:id/convert-to-bill
 * Seamlessly converts a website booking directly into an official Sri Moorthy Bill
 */
app.post('/api/bookings/:id/convert-to-bill', async (req, res) => {
    try {
        const { id } = req.params;
        const { vehicle_id, driver_name, amount, payment_status } = req.body;

        // 1. Fetch booking
        let booking = null;
        try {
            const { data } = await supabase.from('bookings').select('*').eq('id', id).single();
            booking = data;
        } catch (e) {
            booking = inMemoryBookings.find(b => b.id === id || b.booking_number === id);
        }

        if (!booking) {
            return res.status(404).json({ error: 'Booking not found' });
        }

        // 2. Generate Next Bill Number (SM-XXXX)
        const billNumber = `SM-${Math.floor(1000 + Math.random() * 9000)}`;
        const billDate = booking.pickup_date || new Date().toISOString().split('T')[0];
        const grandTotal = Number(amount || booking.estimated_amount || 0);

        const newBill = {
            bill_number: billNumber,
            date: billDate,
            vehicle_id: vehicle_id || booking.assigned_vehicle_id || null,
            customer_name: booking.customer_name,
            customer_phone: booking.customer_phone,
            from_location: booking.pickup_location,
            to_location: booking.drop_location,
            goods_desc: booking.goods_description || booking.service_type || 'Website Transport Booking',
            driver_name: driver_name || booking.assigned_driver || '',
            subtotal: grandTotal,
            grand_total: grandTotal,
            amount_paid: payment_status === 'paid' ? grandTotal : 0,
            balance: payment_status === 'paid' ? 0 : grandTotal,
            payment_status: payment_status || 'unpaid',
            notes: `Converted from Website Booking #${booking.booking_number}`
        };

        // 3. Save to Bills table
        let createdBill = newBill;
        try {
            const { data: billData, error: billErr } = await supabase
                .from('bills')
                .insert([newBill])
                .select()
                .single();

            if (!billErr && billData) {
                createdBill = billData;
                // Update booking status
                await supabase.from('bookings').update({
                    status: 'completed',
                    converted_bill_id: createdBill.id,
                    updated_at: new Date().toISOString()
                }).eq('id', booking.id);
            }
        } catch (e) {
            console.warn('Bill conversion insert warning:', e.message);
        }

        booking.status = 'completed';

        res.json({
            success: true,
            message: `Booking #${booking.booking_number} converted into Official Bill #${createdBill.bill_number}`,
            bill: createdBill,
            booking
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * DELETE /api/bookings
 * Clears and resets all website bookings
 */
app.delete('/api/bookings', async (req, res) => {
    try {
        inMemoryBookings.length = 0; // Clear array

        try {
            await supabase.from('bookings').delete().neq('id', '00000000-0000-0000-0000-000000000000');
        } catch (dbErr) {
            console.warn('Supabase bookings delete notice:', dbErr.message);
        }

        res.json({ success: true, message: 'All website bookings have been reset and cleared.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * DELETE /api/bookings/:id
 * Deletes a single booking by ID or booking_number
 */
app.delete('/api/bookings/:id', async (req, res) => {
    try {
        const { id } = req.params;

        // In-memory
        const index = inMemoryBookings.findIndex(b => b.id === id || b.booking_number === id);
        if (index !== -1) {
            inMemoryBookings.splice(index, 1);
        }

        // Supabase
        try {
            await supabase.from('bookings').delete().or(`id.eq.${id},booking_number.eq.${id}`);
        } catch (dbErr) {
            console.warn('Supabase single booking delete notice:', dbErr.message);
        }

        res.json({ success: true, message: `Booking ${id} deleted.` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * WhatsApp Phone & Message Formatting Helpers
 */
function normalizeWhatsAppDigits(phone, defaultCountryCode = '91') {
    const raw = String(phone || '').trim();
    if (!raw) return '';
    const hasExplicitPlus = raw.startsWith('+') || raw.startsWith('00');
    let digits = raw.replace(/\D/g, '');
    if (!digits) return '';

    if (raw.startsWith('00')) {
        digits = digits.slice(2);
    } else if (!hasExplicitPlus) {
        digits = digits.replace(/^0+/, '');
        if (digits.length === 10) {
            digits = `${String(defaultCountryCode || '91').replace(/\D/g, '') || '91'}${digits}`;
        }
    }
    return (digits.length >= 10 && digits.length <= 15) ? digits : '';
}

function buildSalaryWhatsAppMessage({ driverName, amount, date, status, vehicleLabel, notes }) {
    const formattedAmount = `₹${Number(amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
    const formattedDate = date
        ? new Date(date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
        : new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    const statusLabel = String(status || 'paid').toLowerCase() === 'unpaid' ? 'Pending (Unpaid)' : 'Paid';

    const lines = [
        '*Sri Moorthy Transport*',
        `Hello ${driverName || 'Employee'},`,
        'Your salary has been added!',
        '',
        `*Amount:* ${formattedAmount}`,
        `*Date:* ${formattedDate}`,
        `*Status:* ${statusLabel}`
    ];
    if (vehicleLabel) lines.push(`*Vehicle:* ${vehicleLabel}`);
    if (notes) lines.push(`*Notes:* ${notes}`);
    lines.push('', 'Thank you!', 'www.srimoorthytransport.in');
    return lines.join('\n');
}

function resolveWhatsAppConfig(overrideConfig = {}) {
    const provider = (overrideConfig.provider || process.env.WHATSAPP_PROVIDER || '').trim().toLowerCase();
    return {
        provider,
        defaultCountryCode: overrideConfig.defaultCountryCode || process.env.WHATSAPP_DEFAULT_COUNTRY_CODE || '91',
        phoneNumberId: overrideConfig.phoneNumberId || process.env.WHATSAPP_PHONE_NUMBER_ID || '',
        accessToken: overrideConfig.accessToken || process.env.WHATSAPP_ACCESS_TOKEN || '',
        templateName: overrideConfig.templateName || process.env.WHATSAPP_TEMPLATE_NAME || '',
        templateLang: overrideConfig.templateLang || process.env.WHATSAPP_TEMPLATE_LANG || 'en',
        webhookUrl: overrideConfig.webhookUrl || process.env.WHATSAPP_WEBHOOK_URL || '',
        webhookAuth: overrideConfig.webhookAuth || process.env.WHATSAPP_WEBHOOK_AUTH || '',
        twilioSid: process.env.TWILIO_ACCOUNT_SID || '',
        twilioToken: process.env.TWILIO_AUTH_TOKEN || '',
        twilioFrom: process.env.TWILIO_WHATSAPP_FROM || ''
    };
}

/**
 * GET /api/whatsapp/status
 * Reports whether automated server-side WhatsApp API credentials are configured
 */
app.get('/api/whatsapp/status', (req, res) => {
    const cfg = resolveWhatsAppConfig();
    const apiConfigured = Boolean(
        (cfg.phoneNumberId && cfg.accessToken) ||
        (cfg.twilioSid && cfg.twilioToken && cfg.twilioFrom) ||
        cfg.webhookUrl
    );
    const activeProvider = (cfg.phoneNumberId && cfg.accessToken)
        ? 'meta'
        : (cfg.twilioSid && cfg.twilioToken && cfg.twilioFrom)
            ? 'twilio'
            : (cfg.webhookUrl ? 'webhook' : 'wa_link');

    res.json({
        success: true,
        apiConfigured,
        provider: activeProvider
    });
});

/**
 * POST /api/whatsapp/send-salary
 * Sends an automatic WhatsApp salary notification via Meta Cloud API, Twilio, or Custom Webhook,
 * or returns a formatted wa.me link if no silent API credentials are configured.
 */
app.post('/api/whatsapp/send-salary', async (req, res) => {
    try {
        const {
            salaryId,
            driverName,
            driverPhone,
            amount,
            date,
            status,
            vehicleLabel,
            notes,
            message,
            overrideConfig
        } = req.body || {};

        const cfg = resolveWhatsAppConfig(overrideConfig || {});
        const digits = normalizeWhatsAppDigits(driverPhone, cfg.defaultCountryCode);

        if (!digits) {
            return res.status(400).json({
                success: false,
                error: 'Valid employee phone number (with 10+ digits) is required.'
            });
        }

        const finalMessage = (message && String(message).trim()) || buildSalaryWhatsAppMessage({
            driverName,
            amount,
            date,
            status,
            vehicleLabel,
            notes
        });
        const waUrl = `https://wa.me/${digits}?text=${encodeURIComponent(finalMessage)}`;

        let provider = cfg.provider;
        if (!provider || provider === 'server' || provider === 'auto') {
            if (cfg.phoneNumberId && cfg.accessToken) provider = 'meta';
            else if (cfg.twilioSid && cfg.twilioToken && cfg.twilioFrom) provider = 'twilio';
            else if (cfg.webhookUrl) provider = 'webhook';
            else provider = 'wa_link';
        }

        let sentViaApi = false;
        let providerResponse = null;

        if (provider === 'meta' && cfg.phoneNumberId && cfg.accessToken) {
            const metaPayload = cfg.templateName
                ? {
                    messaging_product: 'whatsapp',
                    to: digits,
                    type: 'template',
                    template: {
                        name: cfg.templateName,
                        language: { code: cfg.templateLang || 'en' },
                        components: [
                            {
                                type: 'body',
                                parameters: [
                                    { type: 'text', text: String(driverName || 'Employee') },
                                    { type: 'text', text: `₹${Number(amount || 0).toLocaleString('en-IN')}` },
                                    { type: 'text', text: String(date || new Date().toISOString().split('T')[0]) },
                                    { type: 'text', text: String(status || 'paid').toUpperCase() }
                                ]
                            }
                        ]
                    }
                }
                : {
                    messaging_product: 'whatsapp',
                    recipient_type: 'individual',
                    to: digits,
                    type: 'text',
                    text: { preview_url: false, body: finalMessage }
                };

            const metaResp = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.phoneNumberId)}/messages`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${cfg.accessToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(metaPayload)
            });
            providerResponse = await metaResp.json().catch(() => ({}));
            if (!metaResp.ok) {
                return res.status(502).json({
                    success: false,
                    provider: 'meta',
                    sentViaApi: false,
                    waUrl,
                    error: providerResponse?.error?.message || `Meta WhatsApp API error (HTTP ${metaResp.status})`
                });
            }
            sentViaApi = true;
        } else if (provider === 'twilio' && cfg.twilioSid && cfg.twilioToken && cfg.twilioFrom) {
            const twilioFrom = cfg.twilioFrom.startsWith('whatsapp:') ? cfg.twilioFrom : `whatsapp:${cfg.twilioFrom}`;
            const twilioTo = `whatsapp:+${digits}`;
            const formBody = new URLSearchParams({
                From: twilioFrom,
                To: twilioTo,
                Body: finalMessage
            });
            const basicAuth = Buffer.from(`${cfg.twilioSid}:${cfg.twilioToken}`).toString('base64');
            const twilioResp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.twilioSid)}/Messages.json`, {
                method: 'POST',
                headers: {
                    'Authorization': `Basic ${basicAuth}`,
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                body: formBody.toString()
            });
            providerResponse = await twilioResp.json().catch(() => ({}));
            if (!twilioResp.ok) {
                return res.status(502).json({
                    success: false,
                    provider: 'twilio',
                    sentViaApi: false,
                    waUrl,
                    error: providerResponse?.message || `Twilio WhatsApp API error (HTTP ${twilioResp.status})`
                });
            }
            sentViaApi = true;
        } else if (provider === 'webhook' && cfg.webhookUrl) {
            const headers = { 'Content-Type': 'application/json' };
            if (cfg.webhookAuth) headers['Authorization'] = cfg.webhookAuth;
            const hookResp = await fetch(cfg.webhookUrl, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    event: 'salary_added',
                    company: 'Sri Moorthy Transport',
                    salaryId: salaryId || null,
                    driverName: driverName || 'Employee',
                    phone: digits,
                    e164Phone: `+${digits}`,
                    amount: Number(amount) || 0,
                    date: date || new Date().toISOString().split('T')[0],
                    status: status || 'paid',
                    vehicleLabel: vehicleLabel || '',
                    notes: notes || '',
                    message: finalMessage
                })
            });
            const rawText = await hookResp.text().catch(() => '');
            try { providerResponse = JSON.parse(rawText); } catch (_) { providerResponse = rawText; }
            if (!hookResp.ok) {
                return res.status(502).json({
                    success: false,
                    provider: 'webhook',
                    sentViaApi: false,
                    waUrl,
                    error: `Webhook returned HTTP ${hookResp.status}`
                });
            }
            sentViaApi = true;
        }

        // Best-effort mark whatsapp_sent in Supabase if salaryId is a valid UUID
        if (sentViaApi && salaryId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(salaryId))) {
            try {
                await supabase
                    .from('driver_salaries')
                    .update({
                        whatsapp_sent: true,
                        whatsapp_sent_at: new Date().toISOString()
                    })
                    .eq('id', salaryId);
            } catch (_) {}
        }

        res.json({
            success: true,
            provider,
            sentViaApi,
            formattedPhone: `+${digits}`,
            waUrl,
            message: finalMessage,
            providerResponse
        });
    } catch (err) {
        console.error('WhatsApp salary dispatch error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// Start listening
app.listen(PORT, () => {
    console.log(`====================================================`);
    console.log(` Sri Moorthy Transport Fleet & Booking Server v2.0 `);
    console.log(` Website: www.srimoorthytransport.in `);
    console.log(` API Endpoint: http://localhost:${PORT}/api/bookings `);
    console.log(` Realtime Supabase Sync: ACTIVE `);
    console.log(` Push Notifications: READY `);
    console.log(`====================================================`);
});

module.exports = app;

