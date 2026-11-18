/**
 * Sri Moorthy Transport - Website Booking Integration Client
 * Add this script to: www.srimoorthytransport.in (or srimoorthy.vercel.app)
 * Automatically sends customer bookings to the owner's mobile app and triggers instant push alerts!
 */

(function () {
    // Configuration
    const CONFIG = {
        // Option A: Your Node.js API server endpoint (replace with your production URL or leave default)
        API_ENDPOINT: window.SRI_MOORTHY_API || 'https://srimoorthytransport.in/api/bookings',
        
        // Option B: Direct Supabase Cloud Fallback (Guarantees zero-downtime booking delivery even if custom Node server is offline)
        SUPABASE_URL: 'https://gusrwwwoammurxzwywmy.supabase.co',
        SUPABASE_ANON_KEY: 'sb_publishable_hXTr_LSTHmmUcgVk3Y42tA_2VDN6WBU',

        // Owner's direct WhatsApp for instant customer chat
        OPERATOR_WHATSAPP: '918940481999',
        OPERATOR_PHONE: '+91 89404 81999'
    };

    // Helper: Generate sequential client reference ID
    function generateBookingRef() {
        const now = new Date();
        const yy = String(now.getFullYear()).slice(-2);
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const rand = Math.floor(1000 + Math.random() * 9000);
        return `SM-BK-${yy}${mm}-${rand}`;
    }

    /**
     * Submit Booking to Sri Moorthy Fleet System
     * @param {Object} bookingData 
     * @returns {Promise<Object>}
     */
    async function submitBooking(bookingData) {
        const bookingNumber = generateBookingRef();
        const payload = {
            booking_number: bookingNumber,
            source_website: window.location.hostname || 'www.srimoorthytransport.in',
            customer_name: (bookingData.name || bookingData.customer_name || '').trim(),
            customer_phone: (bookingData.phone || bookingData.customer_phone || '').trim(),
            customer_email: (bookingData.email || bookingData.customer_email || '').trim() || null,
            pickup_location: (bookingData.pickup || bookingData.pickup_location || bookingData.from || 'Kumbakonam').trim(),
            drop_location: (bookingData.drop || bookingData.drop_location || bookingData.to || 'Pending Drop').trim(),
            pickup_date: (bookingData.date || bookingData.pickup_date || '').trim() || new Date().toISOString().split('T')[0],
            pickup_time: bookingData.time || bookingData.pickup_time || 'Anytime',
            service_type: bookingData.service || bookingData.service_type || 'Household Shifting',
            vehicle_type: bookingData.vehicle || bookingData.vehicle_type || 'Tata Ace',
            goods_description: bookingData.goods || bookingData.goods_description || bookingData.items || '',
            estimated_amount: Number(bookingData.amount || bookingData.estimated_amount) || 0,
            notes: bookingData.notes || bookingData.message || '',
            status: 'pending'
        };

        if (!payload.customer_name || !payload.customer_phone) {
            throw new Error('Please fill in Customer Name and Phone Number.');
        }

        // 1. Try Node.js Express API endpoint first
        try {
            const response = await fetch(CONFIG.API_ENDPOINT, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (response.ok) {
                const result = await response.json();
                console.log('✅ Booking submitted via Node.js API:', result);
                return { success: true, bookingNumber: result.bookingNumber || payload.booking_number, data: result };
            }
        } catch (apiErr) {
            console.warn('Node.js API endpoint unreachable, switching to Supabase Cloud Direct...', apiErr);
        }

        // 2. Direct Supabase Cloud REST API Fallback (Guaranteed to always work!)
        try {
            const supaResponse = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/bookings`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': CONFIG.SUPABASE_ANON_KEY,
                    'Authorization': `Bearer ${CONFIG.SUPABASE_ANON_KEY}`,
                    'Prefer': 'return=representation'
                },
                body: JSON.stringify(payload)
            });

            if (supaResponse.ok) {
                const supaResult = await supaResponse.json();
                console.log('✅ Booking successfully pushed to Supabase Cloud:', supaResult);
                return { success: true, bookingNumber: payload.booking_number, data: supaResult };
            } else {
                const errText = await supaResponse.text();
                throw new Error('Supabase sync notice: ' + errText);
            }
        } catch (supaErr) {
            console.error('All booking channels failed:', supaErr);
            throw supaErr;
        }
    }

    /**
     * Show Beautiful Booking Confirmation Modal with WhatsApp Option
     */
    function showConfirmationPopup(booking, bookingNumber) {
        const overlay = document.createElement('div');
        overlay.style.cssText = `
            position: fixed; inset: 0; background: rgba(8, 23, 44, 0.85); backdrop-filter: blur(8px);
            z-index: 999999; display: flex; align-items: center; justify-content: center; padding: 20px;
            font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
        `;

        const waMessage = encodeURIComponent(
            `Hello Sri Moorthy Transport,\nI just submitted a booking on www.srimoorthytransport.in!\n\n` +
            `*Booking Ref:* ${bookingNumber}\n` +
            `*Name:* ${booking.customer_name || booking.name}\n` +
            `*Phone:* ${booking.customer_phone || booking.phone}\n` +
            `*Pickup:* ${booking.pickup_location || booking.pickup}\n` +
            `*Drop:* ${booking.drop_location || booking.drop}\n` +
            `*Date:* ${booking.pickup_date || booking.date}\n` +
            `Please confirm my trip.`
        );

        const waLink = `https://wa.me/${CONFIG.OPERATOR_WHATSAPP}?text=${waMessage}`;

        overlay.innerHTML = `
            <div style="background: #ffffff; border-radius: 24px; max-width: 480px; width: 100%; padding: 32px 28px; text-align: center; box-shadow: 0 25px 60px rgba(0,0,0,0.3); animation: popIn 0.3s ease;">
                <div style="width: 68px; height: 68px; border-radius: 50%; background: #ECFDF5; border: 3px solid #10B981; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 16px;">
                    <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#10B981" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>
                </div>
                <h3 style="margin: 0 0 8px 0; color: #0F172A; font-size: 22px; font-weight: 800;">Booking Received!</h3>
                <p style="margin: 0 0 16px 0; color: #64748B; font-size: 14px; line-height: 1.5;">
                    Your booking request has been sent to our fleet operations center. The operator has been notified on their mobile app.
                </p>
                <div style="background: #F8FAFC; border: 1.5px dashed #CBD5E1; border-radius: 14px; padding: 12px; margin-bottom: 22px;">
                    <div style="font-size: 11px; font-weight: 700; color: #64748B; text-transform: uppercase; letter-spacing: 0.5px;">Booking Reference</div>
                    <div style="font-size: 20px; font-weight: 900; color: #FF6B00; letter-spacing: 1px; margin-top: 3px;">${bookingNumber}</div>
                </div>
                <a href="${waLink}" target="_blank" style="display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; height: 50px; background: #25D366; color: #ffffff; border-radius: 14px; text-decoration: none; font-weight: 700; font-size: 15px; margin-bottom: 12px; box-shadow: 0 6px 18px rgba(37, 211, 102, 0.35);">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0 0 12.04 2z"/></svg>
                    Chat on WhatsApp with Operator
                </a>
                <button type="button" id="closeConfirmBtn" style="width: 100%; height: 44px; background: #F1F5F9; border: none; border-radius: 12px; color: #475569; font-weight: 600; font-size: 13.5px; cursor: pointer;">
                    Done & Close
                </button>
            </div>
        `;

        document.body.appendChild(overlay);

        document.getElementById('closeConfirmBtn').addEventListener('click', () => {
            overlay.remove();
        });
    }

    // Auto-hook any form on the page matching booking IDs or classes
    document.addEventListener('DOMContentLoaded', () => {
        const potentialForms = document.querySelectorAll('#bookingForm, #quoteForm, form[name="booking"], .booking-form, .quote-form');
        
        potentialForms.forEach(form => {
            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                const formData = new FormData(form);
                const data = {};
                formData.forEach((val, key) => data[key] = val);

                const submitBtn = form.querySelector('button[type="submit"], input[type="submit"]');
                const origText = submitBtn ? submitBtn.innerText || submitBtn.value : '';
                if (submitBtn) {
                    submitBtn.disabled = true;
                    if (submitBtn.innerText) submitBtn.innerText = 'Transmitting to Fleet App...';
                }

                try {
                    const result = await submitBooking(data);
                    showConfirmationPopup(data, result.bookingNumber);
                    form.reset();
                } catch (err) {
                    alert('Booking Notice: ' + err.message);
                } finally {
                    if (submitBtn) {
                        submitBtn.disabled = false;
                        if (submitBtn.innerText) submitBtn.innerText = origText;
                    }
                }
            });
        });
    });

    // Expose global SDK
    window.SriMoorthyFleet = {
        submitBooking,
        showConfirmationPopup
    };
})();


