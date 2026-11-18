# Sri Moorthy Transport - Website to Mobile App Integration Guide
**Domain:** `www.srimoorthytransport.in` (and `srimoorthy.vercel.app`)  
**Target:** Instant Push Notification & Live Sync to Sri Moorthy Mobile Fleet App

---

## 🚀 How It Works (End-to-End Workflow)

```
[Customer on www.srimoorthytransport.in]
                   │
                   ▼ Fills Booking / Free Quote Form
     [srimoorthy-booking-integration.js]
                   │
       ┌───────────┴───────────┐
       ▼ (Primary)             ▼ (Direct Cloud Backup)
[Node.js Express API]    [Supabase Cloud Database]
 (/api/bookings)          (public.bookings table)
       │                       │
       ▼                       ▼
[Web Push / VAPID]       [Supabase Realtime Channel]
       │                       │
       └───────────┬───────────┘
                   ▼
  [Owner's Mobile Fleet App (PWA)]
   • 🔔 Immediate Push Notification with Sound & Vibration
   • 📲 Live badge counter increments (+1)
   • 📋 View full customer & route details
   • 📞 1-click Call / WhatsApp Customer
   • 🚚 1-click Assign Tata Ace / Dost+ Fleet Vehicle
   • 🧾 1-click Convert directly into an Official Bill
```

---

## 🛠️ Step 1: Add Integration Script to `www.srimoorthytransport.in`

In your website's HTML file (e.g., `index.html` or before the closing `</body>` tag), paste:

```html
<!-- Sri Moorthy Fleet Mobile App Real-Time Booking Integration -->
<script src="https://mr-vishal-dev.github.io/kuberatravels/srimoorthy-booking-integration.js"></script>
```

*Or embed the local file `srimoorthy-booking-integration.js` directly onto your server.*

---

## 📋 Step 2: Ensure Your Booking Form Field Names

The integration automatically listens to any form with `id="bookingForm"` or class `class="booking-form"`. Ensure your form fields use any of the standard names below:

| Field | Accepted Input Names | Description |
|---|---|---|
| Customer Name | `name`, `customer_name` | Name of the customer |
| Phone Number | `phone`, `customer_phone` | Contact mobile number |
| Email | `email`, `customer_email` | Optional email |
| Pickup Location | `pickup`, `pickup_location`, `from` | Starting address/city |
| Drop Location | `drop`, `drop_location`, `to` | Destination address/city |
| Preferred Date | `date`, `pickup_date` | Moving / trip date |
| Preferred Time | `time`, `pickup_time` | Preferred slot (e.g. 09:30 AM) |
| Service Type | `service`, `service_type` | Household Shifting, Commercial, etc. |
| Vehicle Required | `vehicle`, `vehicle_type` | Tata Ace, Dost+, Open Truck |
| Goods Description | `goods`, `goods_description`, `items` | Cargo description |
| Notes / Message | `notes`, `message` | Special instructions |

### Example HTML Form on `www.srimoorthytransport.in`:

```html
<form id="bookingForm">
    <input type="text" name="customer_name" placeholder="Your Full Name" required>
    <input type="tel" name="customer_phone" placeholder="Mobile Number (+91)" required>
    <input type="text" name="pickup_location" placeholder="Pickup Address (e.g. Kumbakonam)" required>
    <input type="text" name="drop_location" placeholder="Drop Address (e.g. Thanjavur)" required>
    <input type="date" name="pickup_date" required>
    <select name="service_type">
        <option value="Household Shifting">Household Shifting</option>
        <option value="Commercial Goods">Commercial Goods</option>
        <option value="Local Transport">Local Transport</option>
    </select>
    <textarea name="goods_description" placeholder="List of furniture or goods"></textarea>
    <button type="submit">Confirm Booking</button>
</form>
```

---

## ⚡ Step 3: Run the Node.js API Server

To run the Node.js backend server locally or in production:

```bash
# 1. Start the integration server
npm start
# Server starts on port 5000 (or process.env.PORT)
```

The Node.js server provides:
- `POST /api/bookings`: Webhook receiving submissions.
- `GET /api/bookings`: Fetch list of website bookings.
- `PATCH /api/bookings/:id`: Update status / assign driver.
- `POST /api/bookings/:id/convert-to-bill`: 1-click conversion to billing.
- `POST /api/notifications/subscribe`: Push notification subscription.
- `POST /api/notifications/test`: Test push notification.

---

## 🛡️ Zero-Downtime Guarantee (Direct Cloud Sync)

Even if your Node.js server is undergoing maintenance or restarts, the client script will **automatically fallback directly to Supabase Cloud REST API** (`public.bookings`). Your mobile app will still receive the live booking via **Supabase Realtime**!

