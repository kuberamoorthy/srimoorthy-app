/* ==========================================
   SRI MOORTHY TRANSPORT - FLEET MANAGER APP
   JavaScript Application Logic
   ========================================== */

// ===== DATA STORE (Supabase Cloud Primary with Local Cache) =====
const STORAGE_KEYS = {
    vehicles: 'sm_vehicles',
    bills: 'sm_bills',
    fuel: 'sm_fuel',
    services: 'sm_vehicle_services',
    notifications: 'sm_notifications',
    billCounter: 'sm_bill_counter',
    dieselRate: 'sm_diesel_rate',
    supabaseUrl: 'sm_supabase_url',
    supabaseKey: 'sm_supabase_key',
    storageMethod: 'sm_storage_method',
    employeePhones: 'sm_employee_phones',
    salaryMeta: 'sm_salary_meta',
    whatsappConfig: 'sm_whatsapp_config',
    drivers: 'sm_admin_drivers',
    deletedVehicles: 'sm_deleted_vehicles'
};

// Preset Supabase Cloud Configuration (Client-Safe Publishable Key only)
const DEFAULT_SUPABASE_URL = 'https://gusrwwwoammurxzwywmy.supabase.co';
const DEFAULT_SUPABASE_KEY = 'sb_publishable_hXTr_LSTHmmUcgVk3Y42tA_2VDN6WBU';
const SUPABASE_STORAGE_BUCKET = 'fleet_storage';

// Auto-connect Supabase by default on every app launch
(function sanitizeStoredKeys() {
    try {
        const storedKey = localStorage.getItem('sm_supabase_key');
        if (storedKey && (!storedKey.includes('sb_publishable_') || storedKey === '""')) {
            localStorage.setItem('sm_supabase_key', JSON.stringify(DEFAULT_SUPABASE_KEY));
        }
        const storedUrl = localStorage.getItem('sm_supabase_url');
        if (storedUrl && !storedUrl.includes('.supabase.co')) {
            localStorage.setItem('sm_supabase_url', JSON.stringify(DEFAULT_SUPABASE_URL));
        }
        // Always ensure auto-connect mode on fresh launch
        localStorage.setItem('sm_storage_method', JSON.stringify('supabase'));
        localStorage.removeItem('sm_manual_local_mode');

        // Purge any leftover test artifacts from localStorage cache on startup
        const testDriverNames = new Set(['_Test_WA_WebhookEmp', '_Test_WA_Employee', '_E2E_NewDriver']);
        const testBillCustomers = new Set(['_E2E_BILL_TEST_1', '_E2E_BILL_TEST_2', '_E2E_BOOKING_TEST']);
        const purgeList = (key, pred) => {
            const raw = localStorage.getItem(key);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                const next = parsed.filter(item => !pred(item));
                if (next.length !== parsed.length) localStorage.setItem(key, JSON.stringify(next));
            }
        };
        purgeList('sm_driver_salaries', s => s && testDriverNames.has(s.driverName));
        purgeList('sm_admin_drivers', d => d && testDriverNames.has(d.name));
        purgeList('sm_bills', b => b && testBillCustomers.has(b.customerName));
        purgeList('sm_vehicles', v => v && v.number === 'TN68ZZ9988');
        const rawPhones = localStorage.getItem('sm_employee_phones');
        if (rawPhones) {
            const phoneObj = JSON.parse(rawPhones);
            if (phoneObj && typeof phoneObj === 'object') {
                let changed = false;
                for (const k of Object.keys(phoneObj)) {
                    if (k.toLowerCase().includes('_test_wa') || k.toLowerCase().includes('_e2e_')) {
                        delete phoneObj[k];
                        changed = true;
                    }
                }
                if (changed) localStorage.setItem('sm_employee_phones', JSON.stringify(phoneObj));
            }
        }
    } catch (_) {}
})();

// Supabase Global Client & Storage State
let supabaseClient = null;
let isSupabaseConnected = false;
let hasRelationalTables = false;
let currentStorageMethod = 'supabase';
let hasDriverSalaryPhoneColumns = null;

// ===== DEFAULT VEHICLES =====
const DEFAULT_VEHICLES = [
    {
        id: 'v1',
        uuid: 'efeae18b-7840-4d36-88ae-74d1c2ed3fc7',
        name: 'TATA ACE',
        number: 'TN68C6003',
        type: 'TATA ACE',
        status: 'active',
        color: '#EF5226'
    },
    {
        id: 'v2',
        uuid: 'c3a24376-810e-49c4-9461-681bd9818c9a',
        name: 'TATA ACE',
        number: 'TN68W2419',
        type: 'TATA ACE',
        status: 'active',
        color: '#3b82f6'
    },
    {
        id: 'v3',
        uuid: '4b8e9e8d-68cd-4ed8-be9c-5a40481d3152',
        name: 'DOST+',
        number: 'TN82K1945',
        type: 'DOST+',
        status: 'active',
        color: '#10b981'
    }
];

// ===== UTILITY FUNCTIONS =====
function getStore(key) {
    try {
        const data = localStorage.getItem(key);
        return data ? JSON.parse(data) : null;
    } catch {
        return null;
    }
}

function setStore(key, data) {
    try {
        localStorage.setItem(key, JSON.stringify(data));
    } catch (e) {
        console.error('LocalStorage write failed:', e);
    }
}

function getDeletedVehicleTokens() {
    const list = getStore(STORAGE_KEYS.deletedVehicles);
    return Array.isArray(list) ? list : [];
}

function recordDeletedVehicle(v) {
    if (!v) return;
    const list = new Set(getDeletedVehicleTokens().map(x => String(x)));
    if (v.id) list.add(String(v.id));
    if (v.uuid) list.add(String(v.uuid));
    if (v.number) list.add('plate:' + normalizePlateNumber(v.number));
    setStore(STORAGE_KEYS.deletedVehicles, Array.from(list));
}

function unmarkDeletedVehicle(v) {
    if (!v) return;
    const plateTok = v.number ? ('plate:' + normalizePlateNumber(v.number)) : '';
    const filtered = getDeletedVehicleTokens().filter(tok =>
        String(tok) !== String(v.id) &&
        String(tok) !== String(v.uuid) &&
        (!plateTok || String(tok) !== plateTok)
    );
    setStore(STORAGE_KEYS.deletedVehicles, filtered);
}

function isVehicleDeleted(v) {
    if (!v) return false;
    const list = getDeletedVehicleTokens();
    if (!list.length) return false;
    const set = new Set(list.map(x => String(x)));
    if (v.id && set.has(String(v.id))) return true;
    if (v.uuid && set.has(String(v.uuid))) return true;
    if (v.number && set.has('plate:' + normalizePlateNumber(v.number))) return true;
    return false;
}

function getVehicles() {
    let rawStored = null;
    try {
        rawStored = localStorage.getItem(STORAGE_KEYS.vehicles);
    } catch (_) {}
    if (rawStored === null) {
        const seeded = DEFAULT_VEHICLES.filter(v => !isVehicleDeleted(v));
        setStore(STORAGE_KEYS.vehicles, seeded);
        return seeded;
    }
    const vehicles = getStore(STORAGE_KEYS.vehicles);
    return Array.isArray(vehicles) ? vehicles : [];
}

function saveVehicles(vehicles) {
    setStore(STORAGE_KEYS.vehicles, Array.isArray(vehicles) ? vehicles : []);
}
window.saveVehicles = saveVehicles;

function getBills() {
    return getStore(STORAGE_KEYS.bills) || [];
}

function saveBills(bills) {
    setStore(STORAGE_KEYS.bills, bills);
    recalibrateBillCounter();
}

function getFuelLogs() {
    return getStore(STORAGE_KEYS.fuel) || [];
}

function saveFuelLogs(logs) {
    setStore(STORAGE_KEYS.fuel, logs);
}

function getVehicleServices() {
    return getStore(STORAGE_KEYS.services) || [];
}
window.getVehicleServices = getVehicleServices;

function saveVehicleServices(services) {
    setStore(STORAGE_KEYS.services, services);
}
window.saveVehicleServices = saveVehicleServices;

function getNotifications() {
    return getStore(STORAGE_KEYS.notifications) || [];
}

function saveNotifications(notifs) {
    setStore(STORAGE_KEYS.notifications, notifs);
}

function getHighestExistingBillNumber() {
    const bills = getBills();
    let max = 0;
    (bills || []).forEach(b => {
        if (b && b.billNumber) {
            const m = String(b.billNumber).match(/(\d+)$/);
            if (m) {
                const n = parseInt(m[1], 10);
                if (!isNaN(n) && n > max) max = n;
            }
        }
    });
    return max;
}

function recalibrateBillCounter() {
    const highest = getHighestExistingBillNumber();
    const stored = parseInt(getStore(STORAGE_KEYS.billCounter), 10) || 0;
    // Current database contains 51 bills ending at SM-0055; safe baseline floor is 55
    const floor = highest > 0 ? highest : (stored > 0 ? stored : 55);
    const counterVal = Math.max(highest, stored, floor);
    setStore(STORAGE_KEYS.billCounter, counterVal);
    return counterVal;
}

function peekNextBillNumber() {
    const counterVal = recalibrateBillCounter();
    const nextVal = counterVal + 1;
    return 'SM-' + String(nextVal).padStart(4, '0');
}

function getNextBillNumber() {
    return peekNextBillNumber();
}

function autoChangeBillNumber() {
    const nextNum = getNextBillNumber();
    const billNumberInput = document.getElementById('billNumber');
    if (billNumberInput) {
        billNumberInput.value = nextNum;
        billNumberInput.style.transition = 'all 0.3s ease';
        billNumberInput.style.borderColor = 'var(--green, #10B981)';
        billNumberInput.style.boxShadow = '0 0 10px rgba(16, 185, 129, 0.4)';
        setTimeout(() => {
            billNumberInput.style.borderColor = '';
            billNumberInput.style.boxShadow = '';
        }, 800);
    }
    showToast(`Bill # set to ${nextNum} ⚡`, 'success');
    return nextNum;
}
window.autoChangeBillNumber = autoChangeBillNumber;
window.getNextBillNumber = getNextBillNumber;

function commitBillNumber(billNumberStr) {
    if (!billNumberStr) return;
    const m = String(billNumberStr).match(/(\d+)$/);
    if (m) {
        const num = parseInt(m[1], 10);
        const current = parseInt(getStore(STORAGE_KEYS.billCounter), 10) || 0;
        setStore(STORAGE_KEYS.billCounter, Math.max(current, num));
    }
}

function resetBillNumber(newStartingNumber = 56) {
    const val = Math.max(1, parseInt(newStartingNumber, 10) || 56);
    const counterVal = val - 1; // e.g. Starting with 56 means counter is 55, next is 55+1 = 56
    setStore(STORAGE_KEYS.billCounter, counterVal);
    const formatted = 'SM-' + String(val).padStart(4, '0');
    const billNumberInput = document.getElementById('billNumber');
    if (billNumberInput) {
        billNumberInput.value = formatted;
    }
    showToast(`Bill sequence set to ${formatted} ✅ (Next bill will be ${formatted})`, 'success');
}
window.resetBillNumber = resetBillNumber;

function promptResetBillNumber() {
    const currentMax = getHighestExistingBillNumber() || 55;
    const defaultNext = currentMax + 1;
    const input = prompt(
        `Enter starting bill number sequence.\n\n` +
        `Current highest bill in database: SM-${String(currentMax).padStart(4, '0')}\n` +
        `Recommended next bill number: ${defaultNext} (SM-${String(defaultNext).padStart(4, '0')})`,
        String(defaultNext)
    );
    if (input === null) return;
    const val = parseInt(input.trim(), 10);
    if (isNaN(val) || val < 1) {
        showToast('Please enter a valid positive number', 'error');
        return;
    }
    resetBillNumber(val);
}
window.promptResetBillNumber = promptResetBillNumber;

/**
 * Re-sequence all bills continuously without gaps (SM-0001 to SM-0051)
 */
async function resequenceAllBills(confirmPrompt = true) {
    let bills = getBills();
    if (!bills || bills.length === 0) {
        showToast('No bills found to re-sequence', 'info');
        return;
    }

    if (confirmPrompt) {
        const proceed = confirm(
            `Fix & Re-sequence Bill Numbers:\n\n` +
            `Total bills in database: ${bills.length}\n` +
            `This will sort all bills chronologically by date and renumber them continuously:\n` +
            `SM-0001, SM-0002, ... up to SM-${String(bills.length).padStart(4, '0')}\n\n` +
            `Next bill created will automatically be SM-${String(bills.length + 1).padStart(4, '0')}.\n\n` +
            `Proceed with re-sequencing?`
        );
        if (!proceed) return;
    }

    // Sort bills by date ascending, then createdAt ascending
    bills.sort((a, b) => {
        const dateDiff = new Date(a.date) - new Date(b.date);
        if (dateDiff !== 0) return dateDiff;
        return (new Date(a.createdAt || 0)) - (new Date(b.createdAt || 0));
    });

    // Renumber sequentially
    bills.forEach((b, idx) => {
        b.billNumber = 'SM-' + String(idx + 1).padStart(4, '0');
        b.updatedAt = new Date().toISOString();
    });

    // Save locally
    saveBills(bills);
    setStore(STORAGE_KEYS.billCounter, bills.length);

    // Sync to Supabase if connected
    if (isSupabaseConnected && supabaseClient) {
        try {
            const rows = bills.map(mapBillToSupabase);
            await supabaseClient.from('bills').upsert(rows);
            if (typeof persistFleetToSupabase === 'function') {
                await persistFleetToSupabase();
            }
        } catch (err) {
            console.error('Supabase resequence sync notice:', err);
        }
    }

    recalibrateBillCounter();
    renderBills();
    renderDashboard();
    renderReports();

    showToast(`All ${bills.length} bills successfully renumbered from SM-0001 to SM-${String(bills.length).padStart(4, '0')}! 🎉`, 'success');
}
window.resequenceAllBills = resequenceAllBills;

function isValidUUID(str) {
    return typeof str === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
}

function generateUUID() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
        const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
}

function generateId() {
    return generateUUID();
}

function formatCurrency(amount) {
    return '₹' + Number(amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatDate(dateStr) {
    if (!dateStr) return '-';
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDateShort(dateStr) {
    if (!dateStr) return '-';
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

function normalizePlateNumber(str) {
    return (str || '').toString().replace(/[\s-]/g, '').toUpperCase();
}

const LEGACY_VEHICLE_NUMBERS = {
    'v1': 'TN68C6003',
    'v2': 'TN68W2419',
    'v3': 'TN82K1945'
};

function isItemForVehicle(itemVehicleId, v) {
    if (!v || !itemVehicleId) return false;
    if (itemVehicleId === v.id || (v.uuid && itemVehicleId === v.uuid)) return true;
    const normItem = normalizePlateNumber(itemVehicleId);
    const normPlate = normalizePlateNumber(v.number);
    if (normItem && normPlate && normItem === normPlate) return true;
    if (LEGACY_VEHICLE_NUMBERS[itemVehicleId] && normalizePlateNumber(LEGACY_VEHICLE_NUMBERS[itemVehicleId]) === normPlate) return true;
    if (LEGACY_VEHICLE_NUMBERS[v.id] && normalizePlateNumber(LEGACY_VEHICLE_NUMBERS[v.id]) === normItem) return true;
    return false;
}

function isVehicleMatch(itemVehicleId, targetVehicleId) {
    if (!itemVehicleId || !targetVehicleId) return false;
    if (targetVehicleId === 'all') return true;
    if (itemVehicleId === targetVehicleId) return true;

    const vehicles = getVehicles();
    const targetVeh = vehicles.find(v => isItemForVehicle(targetVehicleId, v));
    const itemVeh = vehicles.find(v => isItemForVehicle(itemVehicleId, v));

    if (targetVeh && itemVeh && (targetVeh === itemVeh || normalizePlateNumber(targetVeh.number) === normalizePlateNumber(itemVeh.number))) {
        return true;
    }
    if (targetVeh && isItemForVehicle(itemVehicleId, targetVeh)) return true;
    if (itemVeh && isItemForVehicle(targetVehicleId, itemVeh)) return true;

    return false;
}

function getVehicleById(id) {
    if (!id) return null;
    const vehicles = getVehicles();
    return vehicles.find(v => isItemForVehicle(id, v)) || null;
}

function getVehicleUUID(vehicleIdOrNumber) {
    if (!vehicleIdOrNumber) return null;
    if (isValidUUID(vehicleIdOrNumber)) return vehicleIdOrNumber;
    const vehicles = getVehicles();
    const v = vehicles.find(veh => isItemForVehicle(vehicleIdOrNumber, veh));
    if (!v) return null;
    if (v.id && isValidUUID(v.id)) return v.id;
    if (v.uuid && isValidUUID(v.uuid)) return v.uuid;
    return null;
}

function getVehicleDisplay(v) {
    if (!v) return '-';
    return `<span style="font-weight:700;margin-right:6px;">${v.name}</span><span class="plate-hsrp sm"><span class="ind-tag">IND</span>${v.number}</span>`;
}

// ===== THEME MODE SYSTEM (Titanium Light Exclusive) =====
function initThemeMode() {
    // Enforce clean Titanium Light theme exclusively
    setThemeMode('light', false);
}

function setThemeMode(mode = 'light', showToastMsg = false) {
    document.documentElement.setAttribute('data-mode', 'light');
    document.body.classList.remove('dark-mode');
    document.body.classList.add('light-mode');
    try {
        localStorage.setItem('sm_theme_mode', 'light');
    } catch (_) {}

    const sunIcons = document.querySelectorAll('.mode-icon-sun');
    const moonIcons = document.querySelectorAll('.mode-icon-moon');
    const modeLabels = document.querySelectorAll('.mode-label-text');

    sunIcons.forEach(i => i.style.display = 'none');
    moonIcons.forEach(i => i.style.display = 'none');
    modeLabels.forEach(l => l.textContent = 'Titanium Light');

    if (showToastMsg && typeof showToast === 'function') {
        showToast('☀️ Titanium Light Mode Active', 'info');
    }
}

function toggleThemeMode() {
    setThemeMode('light', false);
}

// ===== LIVE REALTIME CLOCK & STATUS =====
function startLiveClock() {
    const dateEl = document.getElementById('currentDate');
    if (!dateEl) return;
    dateEl.innerHTML = '<span class="live-clock-time"></span> <span style="opacity:0.35;">|</span> <span class="live-clock-date"></span>';
    const timeSpan = dateEl.querySelector('.live-clock-time');
    const dateSpan = dateEl.querySelector('.live-clock-date');
    let lastDateStr = '';

    function updateClock() {
        const now = new Date();
        if (timeSpan) {
            timeSpan.textContent = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        }
        const dateStr = now.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
        if (dateSpan && dateStr !== lastDateStr) {
            dateSpan.textContent = dateStr;
            lastDateStr = dateStr;
        }
    }
    updateClock();
    setInterval(updateClock, 1000);
}

// ===== COMMAND PALETTE (Ctrl+K) =====
const COMMAND_ITEMS = [
    { id: 'nav-dash', title: 'Dashboard', desc: 'Overview of fleet KPIs & monthly summary', icon: '📊', category: 'Navigation', action: () => navigateTo('dashboard') },
    { id: 'nav-veh', title: 'Vehicles & Fleet Units', desc: 'View fleet profitability, trips and services', icon: '🚚', category: 'Navigation', action: () => navigateTo('vehicles') },
    { id: 'nav-bills', title: 'Billing & Invoices', desc: 'Create, search, filter and print trip invoices', icon: '📄', category: 'Navigation', action: () => navigateTo('billing') },
    { id: 'nav-fuel', title: 'Fuel Logs & Mileage', desc: 'Track diesel logs, expenses and kilometer rates', icon: '⛽', category: 'Navigation', action: () => navigateTo('fuel') },
    { id: 'nav-rep', title: 'Financial Analytics & Reports', desc: 'Profit & Loss, vehicle breakdown, revenue charts', icon: '📈', category: 'Navigation', action: () => navigateTo('reports') },
    { id: 'nav-admin', title: 'Admin Settings (Vehicles & Drivers)', desc: 'Add/remove vehicles, manage drivers & WhatsApp automation', icon: '⚙️', category: 'Admin', action: () => navigateTo('admin') },
    { id: 'act-add-veh', title: 'Add New Fleet Vehicle', desc: 'Register a truck or mini-van into the fleet', icon: '➕', category: 'Admin', action: () => openAdminVehicleModal() },
    { id: 'act-add-drv', title: 'Add New Driver / Employee', desc: 'Add driver name, mobile number & assigned vehicle', icon: '👤', category: 'Admin', action: () => openAdminDriverModal() },
    { id: 'act-wa', title: 'WhatsApp Salary Alert Settings', desc: 'Configure Instant WhatsApp, Webhook or Meta Cloud API', icon: '💬', category: 'Admin', action: openWhatsAppConfigModal },
    { id: 'act-bill', title: 'Create New Bill', desc: 'Quick dispatch new customer invoice', icon: '➕', category: 'Quick Action', action: () => { navigateTo('billing'); setTimeout(openBillModal, 200); } },
    { id: 'act-fuel', title: 'Log Diesel Fuel', desc: 'Add fuel fill-up, liters, rate and odometer', icon: '⛽', category: 'Quick Action', action: () => { navigateTo('fuel'); setTimeout(openFuelModal, 200); } },
    { id: 'act-gps', title: 'Launch Fleet Live GPS', desc: 'Open Fleetocity satellite cockpit in new window', icon: '🛰️', category: 'Telemetry', action: () => window.open('https://app.fleetocity.co.in', '_blank') },
    { id: 'act-theme', title: 'Theme Accent Colors', desc: 'Customize fleet accent colors (Orange, Blue, Green, Purple, Red)', icon: '🎨', category: 'Appearance', action: toggleThemePicker },
    { id: 'act-supa', title: 'Supabase Cloud Database Settings', desc: 'Manage cloud URL, anon key and database tables', icon: '☁️', category: 'System', action: openSupabaseModal },
    { id: 'act-apk', title: 'Install PWA or Export APK', desc: 'Install app to device home screen or build Android APK', icon: '📱', category: 'System', action: openInstallModal },
    { id: 'act-logout', title: 'Lock Application & Sign Out', desc: 'Securely lock the fleet app and return to login screen', icon: '🔒', category: 'Security', action: () => handleLogout(false) },
    { id: 'act-reset', title: 'Reset Database (Clear All Data)', desc: 'Permanently wipe bills & fuel logs to a clean fresh state', icon: '🗑️', category: 'Danger Zone', action: resetDatabase }
];

let selectedCommandIndex = 0;
let filteredCommands = [...COMMAND_ITEMS];

function openCommandPalette() {
    if (!isUserAuthenticated()) return;
    const overlay = document.getElementById('commandPaletteOverlay');
    const input = document.getElementById('commandPaletteInput');
    if (!overlay || !input) return;
    
    overlay.style.display = 'flex';
    input.value = '';
    selectedCommandIndex = 0;
    renderCommandList('');
    setTimeout(() => input.focus(), 50);
}

function closeCommandPalette() {
    const overlay = document.getElementById('commandPaletteOverlay');
    if (overlay) overlay.style.display = 'none';
}

function filterCommandPalette(query) {
    selectedCommandIndex = 0;
    renderCommandList(query);
}

function renderCommandList(query) {
    const list = document.getElementById('commandPaletteList');
    if (!list) return;
    
    const q = (query || '').toLowerCase().trim();
    filteredCommands = COMMAND_ITEMS.filter(item => 
        !q || item.title.toLowerCase().includes(q) || item.desc.toLowerCase().includes(q) || item.category.toLowerCase().includes(q)
    );

    if (filteredCommands.length === 0) {
        list.innerHTML = `<div style="padding:24px;text-align:center;color:var(--text-muted);font-size:13px;">No commands matching "${q}"</div>`;
        return;
    }

    list.innerHTML = filteredCommands.map((item, idx) => `
        <div class="command-item ${idx === selectedCommandIndex ? 'selected' : ''}" onclick="executeCommand(${idx})">
            <span class="command-item-icon">${item.icon}</span>
            <div class="command-item-content">
                <span class="command-item-title">${item.title}</span>
                <span class="command-item-desc">${item.desc}</span>
            </div>
            <span class="command-item-badge">${item.category}</span>
        </div>
    `).join('');
}

function executeCommand(index) {
    if (index >= 0 && index < filteredCommands.length) {
        const cmd = filteredCommands[index];
        closeCommandPalette();
        if (cmd && typeof cmd.action === 'function') {
            cmd.action();
        }
    }
}

// Global Keyboard Shortcut Listener (Ctrl+K, Cmd+K, Escape, Shortcuts)
window.addEventListener('keydown', (e) => {
    // Check if input/textarea is focused for single-letter shortcuts
    const isTyping = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);

    // Ctrl+K or Cmd+K
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const overlay = document.getElementById('commandPaletteOverlay');
        if (overlay && overlay.style.display !== 'none') {
            closeCommandPalette();
        } else {
            openCommandPalette();
        }
        return;
    }

    const overlay = document.getElementById('commandPaletteOverlay');
    if (overlay && overlay.style.display !== 'none') {
        if (e.key === 'Escape') {
            e.preventDefault();
            closeCommandPalette();
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (filteredCommands.length > 0) {
                selectedCommandIndex = (selectedCommandIndex + 1) % filteredCommands.length;
                renderCommandList(document.getElementById('commandPaletteInput')?.value || '');
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (filteredCommands.length > 0) {
                selectedCommandIndex = (selectedCommandIndex - 1 + filteredCommands.length) % filteredCommands.length;
                renderCommandList(document.getElementById('commandPaletteInput')?.value || '');
            }
        } else if (e.key === 'Enter') {
            e.preventDefault();
            executeCommand(selectedCommandIndex);
        }
    }
});

// ===== THEME ACCENT COLOR SYSTEM =====
const THEME_NAMES = {
    orange: 'Transport Orange',
    blue: 'Electric Blue',
    green: 'Emerald Green',
    purple: 'Royal Purple',
    red: 'Crimson Red'
};

function initThemeColor() {
    const savedTheme = localStorage.getItem('sm_theme_color') || 'orange';
    applyThemeColor(savedTheme);
}

function setAppThemeColor(color) {
    localStorage.setItem('sm_theme_color', color);
    applyThemeColor(color);
    showToast(`Accent theme updated to ${THEME_NAMES[color] || color}`, 'info');
    const popover = document.getElementById('themePickerPopover');
    if (popover) popover.classList.remove('show');
}

function applyThemeColor(color) {
    document.documentElement.setAttribute('data-theme', color);
    
    // Update active label in popover and sidebar
    const activeLabel = document.getElementById('activeThemeName');
    if (activeLabel) activeLabel.textContent = THEME_NAMES[color] || color;
    const sidebarLabel = document.getElementById('sidebarActiveTheme');
    if (sidebarLabel) sidebarLabel.textContent = THEME_NAMES[color] || color;

    // Update active swatch buttons
    document.querySelectorAll('.theme-swatch-btn').forEach(btn => {
        if (btn.dataset.color === color) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });
}

function toggleThemePicker() {
    const popover = document.getElementById('themePickerPopover');
    if (!popover) return;
    const isOpen = popover.classList.contains('show');
    
    const notifPanel = document.getElementById('notifPanel');
    if (notifPanel) notifPanel.classList.remove('show');

    if (isOpen) {
        popover.classList.remove('show');
    } else {
        popover.classList.add('show');
    }
}

// ===== SECURE ENTERPRISE AUTHENTICATION SYSTEM =====
const AUTH_CONFIG = {
    username: 'moorthy',
    passwordHash: '6ccfc89bd2a5d5a2cc30ad90667287c4259a3efe870c82769364134b6f31f4fd', // SHA-256 of 'moorthy:kum@12345'
    passwordFallback: 'kum@12345',
    maxAttempts: 5,
    lockoutDurationMs: 30000, // 30 seconds lockout cooldown
    sessionDurationDays: 7, // 7 days persistent if Remember Me is checked
    inactivityTimeoutMs: 30 * 60 * 1000 // 30 minutes auto-lock
};

let lockoutTimerInterval = null;
let lastUserActivityTime = Date.now();
let inactivityInterval = null;

// Cryptographic SHA-256 helper with graceful fallback
async function sha256Hex(str) {
    try {
        if (window.crypto && window.crypto.subtle && window.TextEncoder) {
            const encoder = new TextEncoder();
            const data = encoder.encode(str);
            const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
            const hashArray = Array.from(new Uint8Array(hashBuffer));
            return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
        }
    } catch (e) {
        console.warn('[Security] WebCrypto digest fallback:', e);
    }
    return null;
}

// Session Management
function getAuthSession() {
    try {
        const local = localStorage.getItem('sm_auth_session');
        if (local) {
            const parsed = JSON.parse(local);
            if (parsed && parsed.token && parsed.expiresAt > Date.now() && (parsed.username || '').toLowerCase() === AUTH_CONFIG.username.toLowerCase()) {
                return parsed;
            }
            localStorage.removeItem('sm_auth_session');
        }

        const session = sessionStorage.getItem('sm_auth_session');
        if (session) {
            const parsed = JSON.parse(session);
            if (parsed && parsed.token && parsed.expiresAt > Date.now() && (parsed.username || '').toLowerCase() === AUTH_CONFIG.username.toLowerCase()) {
                return parsed;
            }
            sessionStorage.removeItem('sm_auth_session');
        }
    } catch (err) {
        console.error('[Security] Error reading auth session:', err);
    }
    return null;
}

function isUserAuthenticated() {
    return !!getAuthSession();
}

function saveAuthSession(sessionData, rememberMe) {
    try {
        const payload = JSON.stringify(sessionData);
        if (rememberMe) {
            localStorage.setItem('sm_auth_session', payload);
            sessionStorage.removeItem('sm_auth_session');
        } else {
            sessionStorage.setItem('sm_auth_session', payload);
            localStorage.removeItem('sm_auth_session');
        }
    } catch (e) {
        console.error('[Security] Failed to save auth session:', e);
    }
}

function clearAuthSession() {
    try {
        localStorage.removeItem('sm_auth_session');
        sessionStorage.removeItem('sm_auth_session');
    } catch (_) {}
}

// Failed Attempts & Brute-Force Rate Limiting
function getFailedAttempts() {
    try {
        return parseInt(sessionStorage.getItem('sm_failed_login_attempts') || '0', 10);
    } catch {
        return 0;
    }
}

function setFailedAttempts(count) {
    try {
        sessionStorage.setItem('sm_failed_login_attempts', String(count));
    } catch (_) {}
}

function getLockoutEndTime() {
    try {
        return parseInt(sessionStorage.getItem('sm_login_lockout_until') || '0', 10);
    } catch {
        return 0;
    }
}

function setLockoutEndTime(timestamp) {
    try {
        sessionStorage.setItem('sm_login_lockout_until', String(timestamp));
    } catch (_) {}
}

function checkAndApplyLockout() {
    const lockoutUntil = getLockoutEndTime();
    const now = Date.now();
    const banner = document.getElementById('loginLockoutBanner');
    const timerSpan = document.getElementById('lockoutTimerSeconds');
    const submitBtn = document.getElementById('loginSubmitBtn');
    const userInput = document.getElementById('loginUsername');
    const passInput = document.getElementById('loginPassword');

    if (lockoutUntil > now) {
        const remainingSeconds = Math.ceil((lockoutUntil - now) / 1000);
        if (banner) banner.style.display = 'flex';
        if (timerSpan) timerSpan.textContent = remainingSeconds;
        if (submitBtn) submitBtn.disabled = true;
        if (userInput) userInput.disabled = true;
        if (passInput) passInput.disabled = true;

        if (!lockoutTimerInterval) {
            lockoutTimerInterval = setInterval(() => {
                const updatedNow = Date.now();
                const rem = Math.ceil((lockoutUntil - updatedNow) / 1000);
                if (rem <= 0) {
                    clearInterval(lockoutTimerInterval);
                    lockoutTimerInterval = null;
                    setLockoutEndTime(0);
                    setFailedAttempts(0);
                    if (banner) banner.style.display = 'none';
                    if (submitBtn) submitBtn.disabled = false;
                    if (userInput) userInput.disabled = false;
                    if (passInput) passInput.disabled = false;
                    hideLoginAlert();
                } else {
                    if (timerSpan) timerSpan.textContent = rem;
                }
            }, 1000);
        }
        return true;
    } else {
        if (banner) banner.style.display = 'none';
        if (submitBtn) submitBtn.disabled = false;
        if (userInput) userInput.disabled = false;
        if (passInput) passInput.disabled = false;
        if (lockoutTimerInterval) {
            clearInterval(lockoutTimerInterval);
            lockoutTimerInterval = null;
        }
        return false;
    }
}

// UI Alert & Shake Helpers
function showLoginAlert(msg) {
    const alertEl = document.getElementById('loginAlert');
    const msgEl = document.getElementById('loginAlertMsg');
    if (alertEl && msgEl) {
        msgEl.textContent = msg;
        alertEl.style.display = 'flex';
    }
    const card = document.getElementById('loginCard');
    if (card) {
        card.classList.remove('shake');
        void card.offsetWidth; // trigger reflow
        card.classList.add('shake');
    }
}

function hideLoginAlert() {
    const alertEl = document.getElementById('loginAlert');
    if (alertEl) alertEl.style.display = 'none';
}

function togglePasswordVisibility() {
    const passInput = document.getElementById('loginPassword');
    const showIcon = document.querySelector('.eye-icon-show');
    const hideIcon = document.querySelector('.eye-icon-hide');
    if (!passInput) return;

    if (passInput.type === 'password') {
        passInput.type = 'text';
        if (showIcon) showIcon.style.display = 'none';
        if (hideIcon) hideIcon.style.display = 'inline-block';
    } else {
        passInput.type = 'password';
        if (showIcon) showIcon.style.display = 'inline-block';
        if (hideIcon) hideIcon.style.display = 'none';
    }
}

function onForgotPasswordClick() {
    showToast('Password Assistance: Default operator password is provided by Fleet Control. Call: 8940481999', 'info');
}
window.onForgotPasswordClick = onForgotPasswordClick;

function onLoginReportsClick() {
    showToast('Please sign in with operator credentials to view complete fleet reports & analytics 📊', 'info');
}
window.onLoginReportsClick = onLoginReportsClick;

// Login Submission Handler
async function handleLoginSubmit(event) {
    if (event) event.preventDefault();

    if (checkAndApplyLockout()) {
        showLoginAlert('Too many failed attempts. Account temporarily locked for security.');
        return;
    }

    const usernameInput = document.getElementById('loginUsername');
    const passwordInput = document.getElementById('loginPassword');
    const rememberMeInput = document.getElementById('loginRememberMe');
    const submitBtn = document.getElementById('loginSubmitBtn');
    const spinner = document.getElementById('loginBtnSpinner');
    const btnText = document.getElementById('loginBtnText');

    const enteredUsername = (usernameInput ? usernameInput.value : '').trim();
    const enteredPassword = passwordInput ? passwordInput.value : '';
    const rememberMe = rememberMeInput ? rememberMeInput.checked : true;

    if (!enteredUsername || !enteredPassword) {
        showLoginAlert('Please enter both username and password.');
        if (!enteredUsername && usernameInput) usernameInput.focus();
        else if (passwordInput) passwordInput.focus();
        return;
    }

    // Set UI loading state
    if (submitBtn) submitBtn.disabled = true;
    if (spinner) spinner.style.display = 'inline-block';
    if (btnText) btnText.textContent = 'Verifying Credentials...';

    // Verify credentials
    let isValid = false;
    const isUserMatch = enteredUsername.toLowerCase() === AUTH_CONFIG.username.toLowerCase();

    if (isUserMatch) {
        // Direct password match check
        if (enteredPassword === AUTH_CONFIG.passwordFallback) {
            isValid = true;
        } else {
            // SHA-256 hash validation
            const computedHash = await sha256Hex(`moorthy:${enteredPassword}`);
            if (computedHash === AUTH_CONFIG.passwordHash) {
                isValid = true;
            }
        }
    }

    if (!isValid) {
        // Record failed attempt
        let attempts = getFailedAttempts() + 1;
        setFailedAttempts(attempts);

        if (spinner) spinner.style.display = 'none';
        if (btnText) btnText.textContent = 'Sign In to Dashboard';
        if (submitBtn) submitBtn.disabled = false;

        if (attempts >= AUTH_CONFIG.maxAttempts) {
            const lockoutUntil = Date.now() + AUTH_CONFIG.lockoutDurationMs;
            setLockoutEndTime(lockoutUntil);
            checkAndApplyLockout();
            showLoginAlert(`Security Alert: Maximum attempts exceeded. Locked for 30s.`);
        } else {
            const remaining = AUTH_CONFIG.maxAttempts - attempts;
            showLoginAlert(`Invalid username or password. (${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining)`);
        }

        if (passwordInput) {
            passwordInput.value = '';
            passwordInput.focus();
        }
        return;
    }

    // Successful Authentication
    setFailedAttempts(0);
    setLockoutEndTime(0);
    hideLoginAlert();

    // Trigger Google Password Manager / Browser "Save Password" prompt via Credential Management API
    try {
        if (typeof window !== 'undefined' && window.PasswordCredential && navigator.credentials && typeof navigator.credentials.store === 'function') {
            const formEl = document.getElementById('loginForm');
            let cred = null;
            if (formEl) {
                try {
                    cred = new PasswordCredential(formEl);
                } catch (_) {}
            }
            if (!cred) {
                cred = new PasswordCredential({
                    id: enteredUsername,
                    password: enteredPassword,
                    name: 'SRI MOORTHY TRANSPORT'
                });
            }
            if (cred) {
                navigator.credentials.store(cred).then(() => {
                    console.log('[Auth] Google / Browser credential prompt triggered successfully');
                }).catch((err) => {
                    console.log('[Auth] Credential store handled:', err);
                });
            }
        }
    } catch (credErr) {
        console.log('[Auth] Password credential notice:', credErr);
    }

    const expiryTime = rememberMe 
        ? Date.now() + (AUTH_CONFIG.sessionDurationDays * 24 * 60 * 60 * 1000)
        : Date.now() + (24 * 60 * 60 * 1000);

    const sessionData = {
        username: 'moorthy',
        role: 'Administrator',
        name: 'Sri Moorthy Admin',
        token: 'smt_' + (window.crypto?.randomUUID ? window.crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now()),
        loginTime: Date.now(),
        expiresAt: expiryTime,
        rememberMe: rememberMe
    };

    saveAuthSession(sessionData, rememberMe);

    if (btnText) btnText.textContent = 'Access Granted! Entering Fleet...';

    setTimeout(() => {
        const loginScreen = document.getElementById('loginScreen');
        const appEl = document.getElementById('app');

        if (loginScreen) {
            loginScreen.classList.add('hide');
            setTimeout(() => {
                loginScreen.style.display = 'none';
                loginScreen.classList.remove('hide');
            }, 350);
        }

        if (appEl) {
            appEl.style.display = 'flex';
        }

        // Initialize Application
        try {
            initApp();
        } catch (err) {
            console.error('Error initializing app after login:', err);
        }

        if (spinner) spinner.style.display = 'none';
        if (btnText) btnText.textContent = 'Sign In to Dashboard';
        if (submitBtn) submitBtn.disabled = false;

        showToast('Welcome back, Sri Moorthy! 🚛 Fleet Portal Unlocked', 'success');
        startInactivityTracker();
    }, 120);
}

// Secure Logout / Lock Application
function handleLogout(isAutoLock = false) {
    clearAuthSession();
    closeSidebar();

    const appEl = document.getElementById('app');
    const loginScreen = document.getElementById('loginScreen');
    const passInput = document.getElementById('loginPassword');

    if (appEl) {
        appEl.style.display = 'none';
    }

    if (loginScreen) {
        loginScreen.style.display = 'flex';
        loginScreen.classList.remove('hide');
    }

    if (passInput) {
        passInput.value = '';
    }

    hideLoginAlert();
    checkAndApplyLockout();

    const userInput = document.getElementById('loginUsername');
    if (userInput && !userInput.value) {
        setTimeout(() => userInput.focus(), 100);
    }

    showToast(isAutoLock ? 'Session locked for security due to inactivity 🔒' : 'Signed out safely. System locked 🔒', 'info');
}

// Inactivity Auto-Lock Protection (30 Minutes)
function resetUserActivity() {
    lastUserActivityTime = Date.now();
}

function startInactivityTracker() {
    if (inactivityInterval) return;
    ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll'].forEach(evt => {
        window.addEventListener(evt, resetUserActivity, { passive: true });
    });

    inactivityInterval = setInterval(() => {
        if (!isUserAuthenticated()) return;
        const idleTime = Date.now() - lastUserActivityTime;
        if (idleTime > AUTH_CONFIG.inactivityTimeoutMs) {
            console.log('[Security] Auto-locking session due to inactivity');
            handleLogout(true);
        }
    }, 60000);
}

// ===== SPLASH SCREEN & GATEWAY INITIALIZATION =====
let splashDismissed = false;

// Fast, Instant splash dismissal transitioning to Login / App
function dismissSplash() {
    if (splashDismissed) return;
    splashDismissed = true;

    const splash = document.getElementById('splashScreen');
    const loginScreen = document.getElementById('loginScreen');
    const appEl = document.getElementById('app');

    // Check if user has an active, authenticated session
    const authenticated = isUserAuthenticated();

    if (authenticated) {
        if (splash) {
            splash.classList.add('hide');
            setTimeout(() => { splash.style.display = 'none'; }, 200);
        }
        if (loginScreen) loginScreen.style.display = 'none';
        if (appEl) appEl.style.display = 'flex';
        try {
            initApp();
            startInactivityTracker();
        } catch (err) {
            console.error('Error during app initialization:', err);
        }
    } else {
        // Enforce Login as FIRST page - INSTANT display without splash lag
        if (splash) splash.style.display = 'none';
        if (appEl) appEl.style.display = 'none';
        if (loginScreen) {
            loginScreen.style.display = 'flex';
            checkAndApplyLockout();
            const userInput = document.getElementById('loginUsername');
            if (userInput) {
                // Preserve browser autofilled credentials or focus if empty
                if (!userInput.value) {
                    try {
                        const saved = localStorage.getItem('sm_auth_session');
                        if (saved) {
                            const parsed = JSON.parse(saved);
                            if (parsed && parsed.username) userInput.value = parsed.username;
                        }
                    } catch (_) {}
                    setTimeout(() => userInput.focus(), 80);
                }
            }
            const passInput = document.getElementById('loginPassword');
            if (passInput && !passInput.value) {
                // Keep intact if browser autofilled password
            }
        }
    }
}

// Attach tap / click listener on splash screen
(function attachSplashDismissListeners() {
    const splash = document.getElementById('splashScreen');
    if (splash) {
        splash.addEventListener('click', dismissSplash);
        splash.addEventListener('touchstart', dismissSplash, { passive: true });
    }
    try {
        initThemeMode();
        initThemeColor();
    } catch (_) {}
})();

// Instant load - zero lag
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', dismissSplash);
} else {
    dismissSplash();
}

// ===== DIESEL BENCHMARK RATE SYNC =====
function updateDieselRatesToBenchmark() {
    let logs = getFuelLogs();
    let updated = false;
    logs = logs.map(f => {
        if ((f.fuelType || 'diesel') === 'diesel' && parseFloat(f.rate) < 100) {
            f.rate = 100.22;
            f.totalAmount = parseFloat((parseFloat(f.litres || 0) * 100.22).toFixed(2));
            updated = true;
        }
        return f;
    });
    if (updated) {
        saveFuelLogs(logs);
        if (typeof persistFleetToSupabase === 'function') {
            persistFleetToSupabase();
        }
    }
}

// ===== APP INITIALIZATION =====
function initApp() {
    // Initialize Theme Mode (Obsidian Dark / Titanium Light) & Accent Color
    initThemeMode();
    initThemeColor();

    // Start Live Clock
    startLiveClock();

    // Initialize diesel benchmark rate
    localStorage.setItem('sm_diesel_rate', '100.22');
    updateDieselRatesToBenchmark();

    // Initialize vehicles
    getVehicles();

    // Populate vehicle & driver dropdowns cleanly
    populateVehicleDropdowns();
    populateDriverDropdowns();

    // Recalibrate bill counter so unbooked modal opens do not artificially advance bill numbers
    recalibrateBillCounter();

    // Populate month filter
    populateMonthFilter();

    // Mark off-screen views dirty for fast instant on-demand mobile rendering
    markOffscreenPagesDirty(currentPage);

    // Render active page only for fastest mobile startup
    renderDashboard();

    // Check notifications
    updateNotifications();

    // Initialize Supabase Cloud sync if configured
    initSupabase();

    // Initialize Website Bookings Engine (real-time sync, badges & instant alerts)
    if (typeof initWebsiteBookingsEngine === 'function') {
        initWebsiteBookingsEngine();
    }

    // Add welcome notification if first visit
    if (!getStore('sm_visited')) {
        addNotification('Welcome to Sri Moorthy Fleet Manager! 🚛', 'info');
        setStore('sm_visited', true);
    }

    // Bind direct instant click for Add Driver Salary button
    const addDsBtn = document.getElementById('addDriverSalaryBtn');
    if (addDsBtn) {
        addDsBtn.addEventListener('click', (e) => {
            e.preventDefault();
            openDriverSalaryModal();
        });
    }

    // Dismiss popovers on outside click
    document.addEventListener('click', (e) => {
        const themePopover = document.getElementById('themePickerPopover');
        const themeBtn = document.getElementById('themeBtn');
        if (themePopover && themePopover.classList.contains('show')) {
            if (!themePopover.contains(e.target) && !themeBtn.contains(e.target)) {
                themePopover.classList.remove('show');
            }
        }
    });
}

// ===== NAVIGATION =====
let currentPage = 'dashboard';
const dirtyPages = new Set(['vehicles', 'billing', 'fuel', 'reports', 'bookings', 'admin']);

function markOffscreenPagesDirty(exceptPage = currentPage) {
    ['dashboard', 'vehicles', 'billing', 'fuel', 'reports', 'bookings', 'admin'].forEach(p => {
        if (p !== exceptPage) dirtyPages.add(p);
    });
}

function navigateTo(page) {
    if (!isUserAuthenticated()) {
        handleLogout();
        return;
    }
    currentPage = page;

    // Update pages
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    const targetPage = document.getElementById('page-' + page);
    if (targetPage) targetPage.classList.add('active');

    // Update bottom nav
    document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
    const activeTab = document.querySelector(`.nav-tab[data-page="${page}"]`);
    if (activeTab) activeTab.classList.add('active');

    // Update sidebar
    document.querySelectorAll('.sidebar-link').forEach(l => l.classList.remove('active'));
    const activeLink = document.querySelector(`.sidebar-link[data-page="${page}"]`);
    if (activeLink) activeLink.classList.add('active');

    // Close sidebar
    closeSidebar();

    // Fast jump to top on mobile/desktop without laggy smooth scroll delay
    window.scrollTo(0, 0);

    // Render target page on-demand
    dirtyPages.delete(page);
    if (page === 'dashboard') {
        renderDashboard();
    } else if (page === 'reports') {
        renderReports();
    } else if (page === 'vehicles') {
        if (typeof renderVehicles === 'function') renderVehicles();
    } else if (page === 'billing') {
        if (typeof renderQuickDriverChips === 'function') renderQuickDriverChips();
        if (typeof filterBills === 'function') filterBills();
        else if (typeof renderBills === 'function') renderBills();
    } else if (page === 'fuel') {
        if (typeof populateDriverDropdowns === 'function') populateDriverDropdowns();
        if (typeof renderFuelLogs === 'function') renderFuelLogs();
    } else if (page === 'bookings') {
        if (typeof renderWebsiteBookings === 'function') renderWebsiteBookings();
        if (typeof loadWebsiteBookings === 'function') loadWebsiteBookings(false);
    } else if (page === 'admin') {
        if (typeof renderAdminSettings === 'function') renderAdminSettings();
    }
}

// ===== SIDEBAR =====
function toggleSidebar() {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebarOverlay');
    sidebar.classList.toggle('open');
    overlay.classList.toggle('show');
}

function closeSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebarOverlay').classList.remove('show');
}

// ===== NOTIFICATIONS =====
function toggleNotifications() {
    const panel = document.getElementById('notifPanel');
    panel.classList.toggle('show');
    if (panel.classList.contains('show')) {
        renderNotifications();
    }
}

function addNotification(text, type = 'info') {
    const notifs = getNotifications();
    notifs.unshift({
        id: generateId(),
        text,
        type,
        time: new Date().toISOString(),
        read: false
    });
    if (notifs.length > 50) notifs.pop();
    saveNotifications(notifs);
    updateNotifications();
}

function renderNotifications() {
    const notifs = getNotifications();
    const list = document.getElementById('notifList');
    if (notifs.length === 0) {
        list.innerHTML = '<div class="empty-state"><p>No notifications</p></div>';
        return;
    }
    list.innerHTML = notifs.slice(0, 20).map(n => `
        <div class="notif-item">
            <div class="notif-text">${n.text}</div>
            <div class="notif-time">${formatDate(n.time)}</div>
        </div>
    `).join('');
}

function updateNotifications() {
    const notifs = getNotifications();
    const dot = document.getElementById('notifDot');
    const unread = notifs.filter(n => !n.read);
    if (unread.length > 0) {
        dot.classList.add('show');
    } else {
        dot.classList.remove('show');
    }
}

function clearNotifications() {
    saveNotifications([]);
    renderNotifications();
    updateNotifications();
    document.getElementById('notifPanel').classList.remove('show');
}

// ===== QUICK ADD =====
function openQuickAdd() {
    document.getElementById('quickAddOverlay').classList.add('show');
    document.getElementById('quickAddMenu').classList.add('show');
}

function closeQuickAdd() {
    document.getElementById('quickAddOverlay').classList.remove('show');
    document.getElementById('quickAddMenu').classList.remove('show');
}

// ===== VEHICLE DROPDOWNS =====
function populateVehicleDropdowns() {
    const vehicles = getVehicles();
    const selectors = ['billVehicle', 'fuelVehicle', 'billVehicleFilter', 'fuelVehicleFilter', 'dsVehicle', 'serviceVehicle', 'adVehicleId'];
    selectors.forEach(id => {
        const select = document.getElementById(id);
        if (!select) return;
        const currentVal = select.value;
        // Keep first option
        const firstOption = select.options[0];
        select.innerHTML = '';
        if (firstOption) select.appendChild(firstOption);
        vehicles.forEach(v => {
            const opt = document.createElement('option');
            opt.value = v.id;
            opt.textContent = `${v.name} - ${v.number}`;
            select.appendChild(opt);
        });
        select.value = currentVal;
    });
}

function populateMonthFilter() {
    const select = document.getElementById('fuelMonthFilter');
    if (!select) return;
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    months.forEach((m, i) => {
        const opt = document.createElement('option');
        opt.value = i;
        opt.textContent = m;
        select.appendChild(opt);
    });
}

// Button Success Feedback Helper
function animateButtonSuccess(btn, successText, callback) {
    if (!btn) {
        if (callback) callback();
        return;
    }
    const origHtml = btn.dataset.origHtml || btn.innerHTML;
    const origBg = btn.dataset.origBg || btn.style.background;
    const origBorder = btn.dataset.origBorder || btn.style.borderColor;
    btn.dataset.origHtml = origHtml;
    btn.dataset.origBg = origBg;
    btn.dataset.origBorder = origBorder;

    btn.disabled = true;
    btn.classList.add('btn-saved-success');
    btn.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3" style="vertical-align:middle;margin-right:6px;display:inline-block;animation:checkmarkBounce 0.4s ease;">
            <polyline points="20 6 9 17 4 12"/>
        </svg>
        <span>${successText || 'Saved Successfully!'}</span>
    `;

    setTimeout(() => {
        if (callback) callback();
        setTimeout(() => {
            btn.innerHTML = origHtml;
            btn.style.background = origBg;
            btn.style.borderColor = origBorder;
            btn.disabled = false;
            btn.classList.remove('btn-saved-success');
        }, 350);
    }, 700);
}
window.animateButtonSuccess = animateButtonSuccess;

// ===== DASHBOARD (MONTHLY CALCULATION HUB) =====
let dashboardMonthState = {
    year: new Date().getFullYear(),
    month: new Date().getMonth() // 0-indexed (0=Jan, 9=Oct, etc.)
};
let dashboardMonthUserChanged = false;

function filterRecordsByIsoRange(items, startISO, endISO) {
    return (items || []).filter(item => {
        const d = (item && item.date ? String(item.date) : '').split('T')[0];
        return d >= startISO && d <= endISO;
    });
}

function findLatestMonthWithData(datasets) {
    let latestYM = '';
    (datasets || []).forEach(list => {
        (list || []).forEach(item => {
            const d = (item && item.date ? String(item.date) : '').split('T')[0];
            if (/^\d{4}-\d{2}/.test(d)) {
                const ym = d.slice(0, 7);
                if (ym > latestYM) latestYM = ym;
            }
        });
    });
    if (!latestYM) return null;
    const parts = latestYM.split('-');
    return {
        year: parseInt(parts[0], 10),
        month: parseInt(parts[1], 10) - 1
    };
}

function getDashboardMonthRange() {
    const start = new Date(dashboardMonthState.year, dashboardMonthState.month, 1, 0, 0, 0, 0);
    const end = new Date(dashboardMonthState.year, dashboardMonthState.month + 1, 0, 23, 59, 59, 999);
    const monthName = start.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
    const startStr = start.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    const endStr = end.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

    return {
        start,
        end,
        startISO: formatISODate(start),
        endISO: formatISODate(end),
        monthName,
        label: `${startStr} – ${endStr}`
    };
}

function changeDashboardMonth(delta) {
    dashboardMonthUserChanged = true;
    let newMonth = dashboardMonthState.month + delta;
    let newYear = dashboardMonthState.year;
    if (newMonth < 0) {
        newMonth = 11;
        newYear--;
    } else if (newMonth > 11) {
        newMonth = 0;
        newYear++;
    }
    dashboardMonthState.month = newMonth;
    dashboardMonthState.year = newYear;
    renderDashboard();
}
window.changeDashboardMonth = changeDashboardMonth;

function resetDashboardToCurrentMonth() {
    dashboardMonthUserChanged = true;
    const now = new Date();
    dashboardMonthState.year = now.getFullYear();
    dashboardMonthState.month = now.getMonth();
    renderDashboard();
}
window.resetDashboardToCurrentMonth = resetDashboardToCurrentMonth;

function onDashboardMonthSelectChange() {
    const sel = document.getElementById('dashboardMonthSelect');
    if (!sel || !sel.value) return;
    const parts = sel.value.split('-');
    if (parts.length === 2) {
        dashboardMonthUserChanged = true;
        dashboardMonthState.year = parseInt(parts[0], 10);
        dashboardMonthState.month = parseInt(parts[1], 10);
        renderDashboard();
    }
}
window.onDashboardMonthSelectChange = onDashboardMonthSelectChange;

function populateDashboardMonthSelect() {
    const sel = document.getElementById('dashboardMonthSelect');
    if (!sel) return;

    const now = new Date();
    const monthOptions = [];
    let hasSelected = false;
    // Generate 12 months: 8 past, current, 3 future
    for (let i = -8; i <= 3; i++) {
        const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
        const y = d.getFullYear();
        const m = d.getMonth();
        if (y === dashboardMonthState.year && m === dashboardMonthState.month) hasSelected = true;
        monthOptions.push({ y, m, d });
    }
    if (!hasSelected) {
        monthOptions.unshift({
            y: dashboardMonthState.year,
            m: dashboardMonthState.month,
            d: new Date(dashboardMonthState.year, dashboardMonthState.month, 1)
        });
    }

    sel.innerHTML = monthOptions.map(({ y, m, d }) => {
        const val = `${y}-${m}`;
        const label = d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
        const isSelected = (y === dashboardMonthState.year && m === dashboardMonthState.month);
        const isCurrent = (y === now.getFullYear() && m === now.getMonth());
        return `<option value="${val}" ${isSelected ? 'selected' : ''}>${label}${isCurrent ? ' (Current)' : ''}</option>`;
    }).join('');
}

function renderDashboard() {
    const allBills = getBills();
    const allFuel = getFuelLogs();
    const vehicles = getVehicles();
    const allSalaries = typeof getDriverSalaries === 'function' ? getDriverSalaries() : [];
    const allServices = typeof getVehicleServices === 'function' ? getVehicleServices() : [];

    let dateRange = getDashboardMonthRange();
    let monthlyBills = filterRecordsByIsoRange(allBills, dateRange.startISO, dateRange.endISO);
    let monthlyFuel = filterRecordsByIsoRange(allFuel, dateRange.startISO, dateRange.endISO);
    let monthlySalaries = filterRecordsByIsoRange(allSalaries, dateRange.startISO, dateRange.endISO);
    let monthlyServices = filterRecordsByIsoRange(allServices, dateRange.startISO, dateRange.endISO);

    // On a new month with zero entries yet, auto-focus the latest active month containing records
    if (!dashboardMonthUserChanged &&
        monthlyBills.length === 0 && monthlyFuel.length === 0 &&
        monthlySalaries.length === 0 && monthlyServices.length === 0) {
        const latest = findLatestMonthWithData([allBills, allFuel, allSalaries, allServices]);
        if (latest && (latest.year !== dashboardMonthState.year || latest.month !== dashboardMonthState.month)) {
            dashboardMonthState.year = latest.year;
            dashboardMonthState.month = latest.month;
            dateRange = getDashboardMonthRange();
            monthlyBills = filterRecordsByIsoRange(allBills, dateRange.startISO, dateRange.endISO);
            monthlyFuel = filterRecordsByIsoRange(allFuel, dateRange.startISO, dateRange.endISO);
            monthlySalaries = filterRecordsByIsoRange(allSalaries, dateRange.startISO, dateRange.endISO);
            monthlyServices = filterRecordsByIsoRange(allServices, dateRange.startISO, dateRange.endISO);
        }
    }

    populateDashboardMonthSelect();

    // Update Header Pill and Subtitle
    const headingPill = document.getElementById('dashboardMonthPill');
    if (headingPill) headingPill.textContent = dateRange.monthName;

    const rangeSubtitle = document.getElementById('dashboardMonthRange');
    if (rangeSubtitle) rangeSubtitle.textContent = `Calculations for ${dateRange.label} (Trip Income, Fuel & Net Margin)`;

    // Counts
    const localTripsCount = monthlyBills.filter(b => b.isLocalIncome).length;

    // Gross Revenue
    const monthlyRevenue = monthlyBills.reduce((sum, b) => sum + (parseFloat(b.grandTotal) || 0), 0);

    // Fuel Cost & Litres
    const monthlyFuelCost = monthlyFuel.reduce((sum, f) => sum + (parseFloat(f.totalAmount) || 0), 0);
    const monthlyFuelLitres = monthlyFuel.reduce((sum, f) => sum + (parseFloat(f.litres) || 0), 0);

    // Salary Cost (Standalone salary payments + legacy bill driver salaries in this month)
    const directSalaryCost = monthlySalaries.reduce((sum, s) => sum + (parseFloat(s.amount) || 0), 0);
    const legacyBillSalaries = monthlyBills.reduce((sum, b) => (b.addToDriverSalary && b.driverSalaryAmount) ? sum + (parseFloat(b.driverSalaryAmount) || 0) : sum, 0);
    const monthlySalaryCost = directSalaryCost + legacyBillSalaries;

    // Service & Maintenance Cost
    const monthlyServiceCost = monthlyServices.reduce((sum, s) => sum + (parseFloat(s.amount) || 0), 0);

    // Total Monthly Expenses & Net Monthly Profit
    const monthlyTotalExpenses = monthlyFuelCost + monthlySalaryCost + monthlyServiceCost;
    const monthlyNetProfit = monthlyRevenue - monthlyTotalExpenses;
    const margin = monthlyRevenue > 0 ? ((monthlyNetProfit / monthlyRevenue) * 100).toFixed(1) : '0.0';

    // 1. Update Monthly Calculation Command Hub elements
    const calcGrossEl = document.getElementById('calcGrossIncome');
    if (calcGrossEl) calcGrossEl.textContent = formatCurrency(monthlyRevenue);

    const calcBillsCountEl = document.getElementById('calcBillsCount');
    if (calcBillsCountEl) {
        calcBillsCountEl.textContent = `${monthlyBills.length} Trips (${localTripsCount} Local)`;
    }

    const calcFuelEl = document.getElementById('calcFuelExpense');
    if (calcFuelEl) calcFuelEl.textContent = formatCurrency(monthlyFuelCost);

    const calcFuelLitresEl = document.getElementById('calcFuelLitres');
    if (calcFuelLitresEl) calcFuelLitresEl.textContent = `${monthlyFuelLitres.toFixed(1)} L Diesel`;

    const calcSalaryEl = document.getElementById('calcSalaryExpense');
    if (calcSalaryEl) calcSalaryEl.textContent = formatCurrency(monthlySalaryCost);

    const calcSalaryCountEl = document.getElementById('calcSalaryCount');
    if (calcSalaryCountEl) calcSalaryCountEl.textContent = `${monthlySalaries.length} Salary Entries`;

    const calcServiceEl = document.getElementById('calcServiceExpense');
    if (calcServiceEl) calcServiceEl.textContent = formatCurrency(monthlyServiceCost);

    const calcServiceCountEl = document.getElementById('calcServiceCount');
    if (calcServiceCountEl) calcServiceCountEl.textContent = `${monthlyServices.length} Service Records`;

    const calcNetProfitEl = document.getElementById('calcNetProfit');
    const calcMarginBadgeEl = document.getElementById('calcMarginBadge');
    const calcNetProfitBox = document.getElementById('calcNetProfitBox');
    if (calcNetProfitEl) {
        calcNetProfitEl.textContent = formatCurrency(monthlyNetProfit);
    }
    if (calcMarginBadgeEl) {
        calcMarginBadgeEl.textContent = `${monthlyNetProfit >= 0 ? '+' : ''}${margin}% Margin`;
    }
    if (calcNetProfitBox) {
        calcNetProfitBox.classList.toggle('profit-negative', monthlyNetProfit < 0);
    }

    // 2. Update Standard Dashboard Stat Cards (Now displaying Monthly Calculations)
    const totalVehiclesEl = document.getElementById('totalVehicles');
    if (totalVehiclesEl) totalVehiclesEl.textContent = vehicles.length;

    const totalBillsEl = document.getElementById('totalBills');
    if (totalBillsEl) totalBillsEl.textContent = monthlyBills.length;

    const totalRevenueEl = document.getElementById('totalRevenue');
    if (totalRevenueEl) totalRevenueEl.textContent = formatCurrency(monthlyRevenue);

    const totalFuelCostEl = document.getElementById('totalFuelCost');
    if (totalFuelCostEl) totalFuelCostEl.textContent = formatCurrency(monthlyFuelCost);

    const netProfitEl = document.getElementById('totalNetProfit');
    const netProfitMarginEl = document.getElementById('netProfitMarginBadge');
    const netProfitProgressEl = document.getElementById('netProfitProgressBar');
    const netProfitCard = document.getElementById('statCardNetProfit');

    if (netProfitEl) {
        netProfitEl.textContent = formatCurrency(monthlyNetProfit);
        netProfitEl.style.color = monthlyNetProfit >= 0 ? 'var(--green, #10b981)' : 'var(--red, #ef4444)';
    }
    if (netProfitMarginEl) {
        netProfitMarginEl.textContent = `${monthlyNetProfit >= 0 ? '+' : ''}${margin}% Margin`;
        netProfitMarginEl.className = `stat-trend-chip ${monthlyNetProfit >= 0 ? 'green' : 'red'}`;
    }
    if (netProfitProgressEl) {
        const percent = monthlyRevenue > 0 ? Math.min(100, Math.max(0, (monthlyNetProfit / monthlyRevenue) * 100)) : 0;
        netProfitProgressEl.style.width = `${percent}%`;
        netProfitProgressEl.className = `stat-progress-bar ${monthlyNetProfit >= 0 ? 'green' : 'red'}`;
    }
    if (netProfitCard) {
        netProfitCard.classList.toggle('glow-green', monthlyNetProfit >= 0);
        netProfitCard.classList.toggle('glow-red', monthlyNetProfit < 0);
    }

    // 3. Render Fleet Status Strip & Fleet Cards (Vehicles stats for THIS MONTH)
    updateDashboardFleetStrip(vehicles);
    renderFleetCards(vehicles, monthlyBills, monthlyFuel);
}

function updateDashboardFleetStrip(vehiclesList) {
    const vehicles = vehiclesList || getVehicles();
    const headerLabel = document.getElementById('headerActiveVehiclesLabel');
    const activeCount = vehicles.filter(v => (v.status || 'active') === 'active').length;
    if (headerLabel) headerLabel.textContent = `${activeCount}/${vehicles.length} ACTIVE`;
}

function renderFleetCards(vehicles, bills, fuel) {
    const container = document.getElementById('fleetCards');
    if (!container) return;
    container.innerHTML = vehicles.map(v => {
        const vBills = bills.filter(b => isItemForVehicle(b.vehicleId, v));
        const vFuel = fuel.filter(f => isItemForVehicle(f.vehicleId, v));
        const earnings = vBills.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
        const fuelCost = vFuel.reduce((s, f) => s + (parseFloat(f.totalAmount) || 0), 0);
        const totalLitres = vFuel.reduce((s, f) => s + (parseFloat(f.litres) || 0), 0);

        return `
        <div class="fleet-card">
            <div class="fleet-card-header">
                <div class="fleet-card-vehicle">
                    <div class="fleet-card-icon">
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>
                    </div>
                    <div>
                        <div class="fleet-card-name">${v.name}</div>
                        <div style="margin-top:4px;"><span class="plate-hsrp sm"><span class="ind-tag">IND</span>${v.number}</span></div>
                    </div>
                </div>
                <div style="display:flex;align-items:center;gap:8px;">
                    <span class="fleet-card-status active">Active</span>
                </div>
            </div>
            <div class="fleet-card-stats">
                <div class="fleet-stat">
                    <span class="fleet-stat-label">Month Trips</span>
                    <span class="fleet-stat-value">${vBills.length}</span>
                </div>
                <div class="fleet-stat">
                    <span class="fleet-stat-label">Month Revenue</span>
                    <span class="fleet-stat-value" style="color:var(--green);font-size:14px;">${formatCurrency(earnings)}</span>
                </div>
                <div class="fleet-stat">
                    <span class="fleet-stat-label">Month Fuel</span>
                    <span class="fleet-stat-value" style="font-size:14px;">${totalLitres.toFixed(1)}L</span>
                </div>
            </div>
        </div>`;
    }).join('');
}

// ===== VEHICLES PAGE =====
function renderVehicles() {
    const vehicles = getVehicles();
    const bills = getBills();
    const fuel = getFuelLogs();
    const services = typeof getVehicleServices === 'function' ? getVehicleServices() : [];
    const salaries = typeof getDriverSalaries === 'function' ? getDriverSalaries() : [];
    const container = document.getElementById('vehicleGrid');
    if (!container) return;

    if (vehicles.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="grid-column:1 / -1;">
                <p>No vehicles added yet. Click <strong>Add Vehicle</strong> to register your first truck.</p>
                <button type="button" class="btn-primary-app" style="margin-top:12px;" onclick="openAdminVehicleModal()">Add Vehicle</button>
            </div>`;
        return;
    }

    container.innerHTML = vehicles.map(v => {
        const vBills = bills.filter(b => isItemForVehicle(b.vehicleId, v));
        const vFuel = fuel.filter(f => isItemForVehicle(f.vehicleId, v));
        const vServices = services.filter(s => isItemForVehicle(s.vehicleId, v));
        const vSalaries = salaries.filter(s => isItemForVehicle(s.vehicleId, v));

        const earnings = vBills.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
        const fuelCost = vFuel.reduce((s, f) => s + (parseFloat(f.totalAmount) || 0), 0);
        const serviceCost = vServices.reduce((s, item) => s + (parseFloat(item.amount) || 0), 0);
        const totalLitres = vFuel.reduce((s, f) => s + (parseFloat(f.litres) || 0), 0);

        const legacySalary = vBills.reduce((s, b) => (b.addToDriverSalary && b.driverSalaryAmount) ? s + (parseFloat(b.driverSalaryAmount) || 0) : s, 0);
        const directSalary = vSalaries.reduce((s, item) => s + (parseFloat(item.amount) || 0), 0);
        const driverSalary = legacySalary + directSalary;

        const totalExpenses = fuelCost + driverSalary + serviceCost;
        const vNetProfit = earnings - totalExpenses;
        const safeId = escapeWaHtml(v.id);

        return `
        <div class="vehicle-card">
            <div class="vehicle-card-top">
                <div class="vehicle-icon-lg">
                    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>
                </div>
                <div class="vehicle-info">
                    <h3>${escapeWaHtml(v.name)}</h3>
                    <div style="margin-top:6px;"><span class="plate-hsrp"><span class="ind-tag">IND</span>${escapeWaHtml(v.number)}</span></div>
                </div>
            </div>
            <div class="vehicle-stats-grid">
                <div class="vehicle-stat-item">
                    <span class="v-label">Total Trips</span>
                    <span class="v-value">${vBills.length}</span>
                </div>
                <div class="vehicle-stat-item">
                    <span class="v-label">Gross Revenue</span>
                    <span class="v-value" style="color:var(--green);">${formatCurrency(earnings)}</span>
                </div>
                <div class="vehicle-stat-item">
                    <span class="v-label">Fuel Cost</span>
                    <span class="v-value" style="color:var(--red);">${formatCurrency(fuelCost)}</span>
                </div>
                <div class="vehicle-stat-item">
                    <span class="v-label">Fuel Used</span>
                    <span class="v-value">${totalLitres.toFixed(1)}L</span>
                </div>
                <div class="vehicle-stat-item" style="border:1px solid rgba(232,93,4,0.22);background:rgba(232,93,4,0.05);">
                    <span class="v-label" style="color:var(--orange);">Service Expense</span>
                    <span class="v-value" style="color:var(--orange);">${formatCurrency(serviceCost)}</span>
                </div>
                <div class="vehicle-stat-item">
                    <span class="v-label">Net Profit</span>
                    <span class="v-value" style="color:${vNetProfit >= 0 ? 'var(--green)' : 'var(--red)'};">${formatCurrency(vNetProfit)}</span>
                </div>
            </div>
            <div class="vehicle-card-footer-actions">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <button type="button" class="vehicle-service-action-btn" onclick="openVehicleServiceModal(null, '${safeId}')" title="Log service expense for ${escapeWaHtml(v.number)}">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
                        Service
                    </button>
                    <button type="button" class="admin-btn-xs" onclick="openAdminVehicleModal('${safeId}')">Edit</button>
                    <button type="button" class="admin-btn-xs danger" onclick="deleteAdminVehicleById('${safeId}')">Delete</button>
                </div>
                <a href="https://app.fleetocity.co.in" target="_blank" rel="noopener noreferrer" class="vehicle-gps-action-btn">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a8 8 0 0 0-8 8c0 5.25 8 12 8 12s8-6.75 8-12a8 8 0 0 0-8-8z"/><circle cx="12" cy="10" r="3"/></svg>
                    Live GPS
                </a>
            </div>
        </div>`;
    }).join('');
}

// ===================================================
// DRIVER SALARIES STORE & MANAGEMENT
// ===================================================
function getDriverSalaries() {
    try {
        const data = localStorage.getItem('sm_driver_salaries');
        return data ? JSON.parse(data) : [];
    } catch (e) {
        console.error('Error reading driver salaries:', e);
        return [];
    }
}
window.getDriverSalaries = getDriverSalaries;

function saveDriverSalaries(list) {
    try {
        localStorage.setItem('sm_driver_salaries', JSON.stringify(list));
    } catch (e) {
        console.error('Error saving driver salaries:', e);
    }
}
window.saveDriverSalaries = saveDriverSalaries;

// ===================================================
// SELF-SERVICE ADMIN SETTINGS: DRIVERS & FLEET VEHICLES
// ===================================================
function getManagedDriverState() {
    let raw = null;
    try { raw = localStorage.getItem(STORAGE_KEYS.drivers); } catch (_) {}
    if (raw === null) {
        const phoneBook = typeof getEmployeePhoneBook === 'function' ? getEmployeePhoneBook() : {};
        const seededNames = ['Kumar', 'Thanda Padi'];
        const knownMap = new Map();
        const addName = (nm) => {
            const clean = String(nm || '').trim();
            if (!clean || clean.toLowerCase() === 'saravanan') return;
            const k = clean.toLowerCase();
            if (!knownMap.has(k)) knownMap.set(k, clean);
        };
        seededNames.forEach(addName);
        if (typeof getDriverSalaries === 'function') getDriverSalaries().forEach(s => addName(s.driverName));
        if (typeof getFuelLogs === 'function') getFuelLogs().forEach(f => {
            if (f.driver && f.driver.trim().toLowerCase() !== 'owner' && f.driver.trim().toLowerCase() !== 'other') addName(f.driver);
        });
        const initialItems = Array.from(knownMap.values()).map((name, idx) => {
            const pb = phoneBook[name.toLowerCase().replace(/\s+/g, ' ')];
            return {
                id: 'drv-' + (idx + 1),
                name,
                phone: pb ? pb.phone : '',
                role: 'Fleet Driver',
                vehicleId: '',
                license: '',
                status: 'active',
                updatedAt: new Date().toISOString()
            };
        });
        const state = { items: initialItems, deletedNames: [], updatedAt: new Date().toISOString() };
        setStore(STORAGE_KEYS.drivers, state);
        return state;
    }
    const stored = getStore(STORAGE_KEYS.drivers);
    if (Array.isArray(stored)) {
        return { items: stored, deletedNames: [], updatedAt: new Date().toISOString() };
    }
    if (stored && typeof stored === 'object') {
        return {
            items: Array.isArray(stored.items) ? stored.items : [],
            deletedNames: Array.isArray(stored.deletedNames) ? stored.deletedNames : [],
            updatedAt: stored.updatedAt || ''
        };
    }
    return { items: [], deletedNames: [], updatedAt: '' };
}

function getManagedDrivers() {
    return getManagedDriverState().items;
}
window.getManagedDrivers = getManagedDrivers;

function getActiveManagedDrivers() {
    return getManagedDrivers().filter(d => (d.status || 'active') === 'active');
}

function saveManagedDriverState(state, syncCloud = true) {
    const nextState = {
        items: Array.isArray(state.items) ? state.items : [],
        deletedNames: Array.isArray(state.deletedNames) ? state.deletedNames : [],
        updatedAt: new Date().toISOString()
    };
    setStore(STORAGE_KEYS.drivers, nextState);
    if (typeof saveEmployeePhone === 'function') {
        nextState.items.forEach(d => {
            if (d && d.name && d.phone) saveEmployeePhone(d.name, d.phone);
        });
    }
    if (syncCloud && typeof isSupabaseConnected !== 'undefined' && isSupabaseConnected) {
        syncSalaryWhatsAppSettingsToSupabase();
    }
}

// Helper: Known drivers from Admin Directory + historical records
function getKnownDrivers() {
    const state = getManagedDriverState();
    const deletedSet = new Set(state.deletedNames.map(x => String(x).toLowerCase()));
    const known = new Set();
    state.items.forEach(d => { if (d && d.name) known.add(d.name.trim()); });
    getDriverSalaries().forEach(s => {
        const clean = (s.driverName || '').trim();
        if (clean && clean.toLowerCase() !== 'saravanan' && !deletedSet.has(clean.toLowerCase())) known.add(clean);
    });
    return Array.from(known).sort();
}
window.getKnownDrivers = getKnownDrivers;

function populateDriverDropdowns() {
    const drivers = getActiveManagedDrivers();

    // 1. Update Fuel Log modal Driver select
    const fuelDriverSel = document.getElementById('fuelDriver');
    if (fuelDriverSel) {
        const prev = fuelDriverSel.value;
        const opts = ['<option value="">Select Driver</option>'];
        const seenUpper = new Set();
        drivers.forEach(d => {
            const up = d.name.trim().toUpperCase();
            if (!seenUpper.has(up)) {
                seenUpper.add(up);
                opts.push(`<option value="${escapeWaHtml(up)}">${escapeWaHtml(d.name)}</option>`);
            }
        });
        if (!seenUpper.has('OWNER')) opts.push('<option value="OWNER">OWNER</option>');
        opts.push('<option value="OTHER">Other Driver (Type Below)...</option>');
        fuelDriverSel.innerHTML = opts.join('');
        if (prev) fuelDriverSel.value = prev;
    }

    // 2. Update Billing Quick Driver Box
    renderQuickDriverChips();

    // 3. Update Driver Salary Modal checkboxes
    renderModalDriverCards();

    // 4. Update Driver suggestions datalist
    if (typeof populateDriverSuggestions === 'function') populateDriverSuggestions();
}
window.populateDriverDropdowns = populateDriverDropdowns;

function renderQuickDriverChips() {
    const wrap = document.getElementById('dsqDriversContainer');
    if (!wrap) return;
    const drivers = getActiveManagedDrivers();
    const avatarClasses = ['avatar-kumar', 'avatar-thandapadi'];
    const chipsHtml = drivers.slice(0, 6).map((d, idx) => {
        const initial = escapeWaHtml((d.name || 'D').trim().charAt(0).toUpperCase());
        const jsName = escapeWaHtml(d.name).replace(/'/g, '&#39;');
        const avClass = avatarClasses[idx % avatarClasses.length];
        return `
            <button type="button" class="btn-dsq-driver" onclick="openDriverSalaryModalWith('${jsName}')">
                <span class="dsq-chk-pill"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5"><polyline points="20 6 9 17 4 12"/></svg></span>
                <span class="dsq-avatar ${avClass}">${initial}</span>
                <span class="dsq-name">${escapeWaHtml(d.name)}</span>
            </button>`;
    }).join('');
    wrap.innerHTML = chipsHtml + `
        <button type="button" class="btn-dsq-add" onclick="openDriverSalaryModal()">
            <span>Other / Custom</span>
        </button>`;
}

function renderModalDriverCards() {
    const grid = document.getElementById('dsPrimaryDriversGrid');
    if (!grid) return;
    const drivers = getActiveManagedDrivers();
    const hintLabel = document.getElementById('dsLabelDriverNames');
    if (hintLabel) {
        hintLabel.textContent = drivers.length ? drivers.slice(0, 4).map(d => d.name).join(' • ') : 'Enter driver name below';
    }
    if (!drivers.length) {
        grid.innerHTML = '<div style="font-size:12px;color:var(--text-muted);padding:4px 0;">No saved drivers yet — add drivers in Admin Settings or type name below.</div>';
        return;
    }
    const avatarClasses = ['avatar-kumar', 'avatar-thandapadi'];
    grid.innerHTML = drivers.map((d, idx) => {
        const cleanName = d.name || '';
        const jsName = escapeWaHtml(cleanName).replace(/'/g, '&#39;');
        const initial = escapeWaHtml(cleanName.charAt(0).toUpperCase() || 'D');
        const avClass = avatarClasses[idx % avatarClasses.length];
        const phoneSub = d.phone || getEmployeePhoneForName(cleanName);
        return `
            <div class="driver-checkbox-card" data-driver-name="${escapeWaHtml(cleanName)}" onclick="onDriverCardClick('${jsName}', event)">
                <div class="driver-card-checkbox-box">
                    <input type="checkbox" class="driver-select-chk-input" onclick="event.stopPropagation()" onchange="onDriverCheckboxToggle('${jsName}', this.checked)">
                    <span class="custom-driver-chk-ui">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3.5">
                            <polyline points="20 6 9 17 4 12"/>
                        </svg>
                    </span>
                </div>
                <div class="driver-card-avatar ${avClass}">${initial}</div>
                <div class="driver-card-info">
                    <span class="driver-card-name">${escapeWaHtml(cleanName)}</span>
                    <span class="driver-card-role">${phoneSub ? escapeWaHtml(phoneSub) : escapeWaHtml(d.role || 'Fleet Driver')}</span>
                </div>
            </div>`;
    }).join('');
}

function renderAdminSettings() {
    const vehicles = getVehicles();
    const drivers = getManagedDrivers();
    const bills = getBills();
    const fuel = getFuelLogs();
    const salaries = getDriverSalaries();

    const vCountEl = document.getElementById('adminTotalVehiclesCount');
    const dCountEl = document.getElementById('adminTotalDriversCount');
    const waModeEl = document.getElementById('adminWaModeStatus');
    const cloudEl = document.getElementById('adminCloudStatus');

    if (vCountEl) vCountEl.textContent = vehicles.length;
    if (dCountEl) dCountEl.textContent = drivers.filter(d => (d.status || 'active') === 'active').length;
    if (waModeEl) waModeEl.textContent = getWhatsAppModeDisplayName(getWhatsAppConfig().provider);
    if (cloudEl) {
        cloudEl.textContent = (typeof isSupabaseConnected !== 'undefined' && isSupabaseConnected)
            ? (hasRelationalTables ? 'Supabase Active' : 'SQL Setup Needed')
            : 'Offline / Local';
    }

    const vListEl = document.getElementById('adminVehiclesList');
    if (vListEl) {
        if (!vehicles.length) {
            vListEl.innerHTML = '<div class="empty-state" style="padding:24px 12px;"><p>No vehicles added yet. Click <strong>Add Vehicle</strong> above.</p></div>';
        } else {
            vListEl.innerHTML = vehicles.map(v => {
                const tripCount = bills.filter(b => isItemForVehicle(b.vehicleId, v)).length;
                const fuelCount = fuel.filter(f => isItemForVehicle(f.vehicleId, v)).length;
                const st = (v.status || 'active').toLowerCase();
                const bg = v.color || '#E85D04';
                const safeId = escapeWaHtml(v.id);
                return `
                <div class="admin-entity-row">
                    <div class="admin-entity-main">
                        <div class="admin-entity-badge" style="background:${escapeWaHtml(bg)};">${escapeWaHtml((v.name || 'V').charAt(0).toUpperCase())}</div>
                        <div class="admin-entity-info">
                            <div class="admin-entity-title">
                                <span>${escapeWaHtml(v.name)}</span>
                                <span class="plate-hsrp sm"><span class="ind-tag">IND</span>${escapeWaHtml(v.number)}</span>
                                <span class="admin-status-tag ${st}">${escapeWaHtml(st)}</span>
                            </div>
                            <div class="admin-entity-meta">
                                <span>${escapeWaHtml(v.type || v.name)}</span>
                                <span>•</span>
                                <span>${tripCount} trips • ${fuelCount} fuel logs</span>
                            </div>
                        </div>
                    </div>
                    <div class="admin-entity-actions">
                        <button type="button" class="admin-btn-xs" onclick="openAdminVehicleModal('${safeId}')">Edit</button>
                        <button type="button" class="admin-btn-xs danger" onclick="deleteAdminVehicleById('${safeId}')">Delete</button>
                    </div>
                </div>`;
            }).join('');
        }
    }

    const dListEl = document.getElementById('adminDriversList');
    if (dListEl) {
        if (!drivers.length) {
            dListEl.innerHTML = '<div class="empty-state" style="padding:24px 12px;"><p>No drivers added yet. Click <strong>Add Driver</strong> above.</p></div>';
        } else {
            dListEl.innerHTML = drivers.map(d => {
                const phone = d.phone || getEmployeePhoneForName(d.name);
                const salCount = salaries.filter(s => normalizeDriverKey(s.driverName) === normalizeDriverKey(d.name)).length;
                const vObj = d.vehicleId ? getVehicleById(d.vehicleId) : null;
                const st = (d.status || 'active').toLowerCase();
                const safeId = escapeWaHtml(d.id);
                const jsName = escapeWaHtml(d.name).replace(/'/g, '&#39;');
                return `
                <div class="admin-entity-row">
                    <div class="admin-entity-main">
                        <div class="admin-entity-badge" style="background:#0F172A;">${escapeWaHtml((d.name || 'D').charAt(0).toUpperCase())}</div>
                        <div class="admin-entity-info">
                            <div class="admin-entity-title">
                                <span>${escapeWaHtml(d.name)}</span>
                                <span class="admin-status-tag ${st}">${escapeWaHtml(st)}</span>
                            </div>
                            <div class="admin-entity-meta">
                                <span>${escapeWaHtml(d.role || 'Fleet Driver')}</span>
                                ${phone ? `<span class="salary-phone-chip">📞 ${escapeWaHtml(phone)}</span>` : '<span class="salary-phone-missing">No phone number</span>'}
                                ${vObj ? `<span>• ${escapeWaHtml(vObj.number)}</span>` : ''}
                                <span>• ${salCount} payouts</span>
                            </div>
                        </div>
                    </div>
                    <div class="admin-entity-actions">
                        <button type="button" class="admin-btn-xs wa" onclick="openDriverSalaryModal('', '${jsName}')" title="Add salary & send WhatsApp alert">Salary</button>
                        <button type="button" class="admin-btn-xs" onclick="openAdminDriverModal('${safeId}')">Edit</button>
                        <button type="button" class="admin-btn-xs danger" onclick="deleteAdminDriverById('${safeId}')">Delete</button>
                    </div>
                </div>`;
            }).join('');
        }
    }
}
window.renderAdminSettings = renderAdminSettings;

function mapVehicleToSupabase(v) {
    const uid = isValidUUID(v.id) ? v.id : (isValidUUID(v.uuid) ? v.uuid : generateUUID());
    return {
        id: uid,
        name: String(v.name || '').trim(),
        number: normalizePlateNumber(v.number),
        type: String(v.type || v.name || '').trim(),
        color: v.color || '#E85D04',
        status: v.status || 'active',
        updated_at: new Date().toISOString()
    };
}

async function uploadVehicleToSupabase(v) {
    if (!isSupabaseConnected || !hasRelationalTables) return;
    try {
        const row = mapVehicleToSupabase(v);
        const { error } = await supabaseUpsertTable('vehicles', [row], 'number');
        if (error) console.warn('Supabase vehicle upsert warning:', error);
    } catch (e) {
        console.warn('uploadVehicleToSupabase notice:', e);
    }
}

async function deleteVehicleFromSupabase(v) {
    if (!isSupabaseConnected || !hasRelationalTables || !v) return;
    const { url, key } = getSupabaseActiveCredentials();
    const uid = isValidUUID(v.id) ? v.id : (isValidUUID(v.uuid) ? v.uuid : null);
    try {
        if (uid) {
            await supabaseDeleteById('vehicles', uid);
        } else if (v.number) {
            await fetch(`${url}/rest/v1/vehicles?number=eq.${encodeURIComponent(normalizePlateNumber(v.number))}`, {
                method: 'DELETE',
                headers: { 'apikey': key, 'Authorization': `Bearer ${key}` }
            });
        }
    } catch (e) {
        console.warn('deleteVehicleFromSupabase notice:', e);
    }
}

function openAdminVehicleModal(vehicleId) {
    const modal = document.getElementById('adminVehicleModal');
    if (!modal) return;
    const vehicles = getVehicles();
    const existing = vehicleId ? vehicles.find(v => String(v.id) === String(vehicleId)) : null;

    document.getElementById('adminVehicleModalTitle').textContent = existing ? 'Edit Fleet Vehicle' : 'Add Fleet Vehicle';
    document.getElementById('avId').value = existing ? existing.id : '';
    document.getElementById('avName').value = existing ? (existing.name || '') : '';
    document.getElementById('avNumber').value = existing ? (existing.number || '') : '';
    document.getElementById('avType').value = existing ? (existing.type || 'TATA ACE') : 'TATA ACE';
    document.getElementById('avStatus').value = existing ? (existing.status || 'active') : 'active';
    document.getElementById('avColor').value = existing ? (existing.color || '#E85D04') : '#E85D04';

    modal.classList.add('show');
}
window.openAdminVehicleModal = openAdminVehicleModal;

function closeAdminVehicleModal() {
    const modal = document.getElementById('adminVehicleModal');
    if (modal) modal.classList.remove('show');
}
window.closeAdminVehicleModal = closeAdminVehicleModal;

async function saveAdminVehicle(event) {
    event.preventDefault();
    const id = document.getElementById('avId').value.trim();
    const name = document.getElementById('avName').value.trim().toUpperCase();
    const number = normalizePlateNumber(document.getElementById('avNumber').value);
    const type = document.getElementById('avType').value || name;
    const status = document.getElementById('avStatus').value || 'active';
    const color = document.getElementById('avColor').value || '#E85D04';

    if (!name || !number) {
        showToast('Please enter vehicle model and registration number', 'error');
        return;
    }

    const vehicles = getVehicles();
    const dup = vehicles.find(v => normalizePlateNumber(v.number) === number && String(v.id) !== String(id));
    if (dup) {
        showToast(`Vehicle ${number} already exists in your fleet`, 'error');
        return;
    }

    let savedRecord;
    if (id) {
        const idx = vehicles.findIndex(v => String(v.id) === String(id));
        if (idx !== -1) {
            const uid = isValidUUID(vehicles[idx].uuid) ? vehicles[idx].uuid : (isValidUUID(vehicles[idx].id) ? vehicles[idx].id : generateUUID());
            savedRecord = { ...vehicles[idx], uuid: uid, name, number, type, status, color, updatedAt: new Date().toISOString() };
            vehicles[idx] = savedRecord;
        }
    }
    if (!savedRecord) {
        const newUuid = generateUUID();
        savedRecord = { id: newUuid, uuid: newUuid, name, number, type, status, color, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        vehicles.push(savedRecord);
    }

    unmarkDeletedVehicle(savedRecord);
    saveVehicles(vehicles);
    populateVehicleDropdowns();
    if (typeof populateReportVehicleFilter === 'function') populateReportVehicleFilter();
    updateDashboardFleetStrip(vehicles);
    markOffscreenPagesDirty(currentPage);
    if (currentPage === 'vehicles') renderVehicles();
    if (currentPage === 'admin') renderAdminSettings();
    renderDashboard();

    closeAdminVehicleModal();
    showToast(`${id ? 'Updated' : 'Added'} vehicle ${name} (${number})!`, 'success');

    if (typeof isSupabaseConnected !== 'undefined' && isSupabaseConnected) {
        await uploadVehicleToSupabase(savedRecord);
        await syncSalaryWhatsAppSettingsToSupabase();
    }
}
window.saveAdminVehicle = saveAdminVehicle;

async function deleteAdminVehicleById(vehicleId) {
    const vehicles = getVehicles();
    const target = vehicles.find(v => String(v.id) === String(vehicleId));
    if (!target) return;

    const proceed = confirm(`Delete vehicle ${target.name} (${target.number}) from fleet?\n\nExisting historical bills, fuel logs and reports will be kept intact.`);
    if (!proceed) return;

    recordDeletedVehicle(target);
    const updated = vehicles.filter(v => String(v.id) !== String(vehicleId));
    saveVehicles(updated);

    populateVehicleDropdowns();
    if (typeof populateReportVehicleFilter === 'function') populateReportVehicleFilter();
    updateDashboardFleetStrip(updated);
    markOffscreenPagesDirty(currentPage);
    if (currentPage === 'vehicles') renderVehicles();
    if (currentPage === 'admin') renderAdminSettings();
    renderDashboard();

    showToast(`Deleted vehicle ${target.name} (${target.number})`, 'info');

    if (typeof isSupabaseConnected !== 'undefined' && isSupabaseConnected) {
        await deleteVehicleFromSupabase(target);
        await syncSalaryWhatsAppSettingsToSupabase();
    }
}
window.deleteAdminVehicleById = deleteAdminVehicleById;

function openAdminDriverModal(driverId) {
    const modal = document.getElementById('adminDriverModal');
    if (!modal) return;
    populateVehicleDropdowns();
    const drivers = getManagedDrivers();
    const existing = driverId ? drivers.find(d => String(d.id) === String(driverId)) : null;

    document.getElementById('adminDriverModalTitle').textContent = existing ? 'Edit Driver / Staff' : 'Add Driver / Staff';
    document.getElementById('adId').value = existing ? existing.id : '';
    document.getElementById('adName').value = existing ? (existing.name || '') : '';
    document.getElementById('adPhone').value = existing ? (existing.phone || getEmployeePhoneForName(existing.name) || '') : '';
    document.getElementById('adRole').value = existing ? (existing.role || 'Fleet Driver') : 'Fleet Driver';
    document.getElementById('adVehicleId').value = existing ? (existing.vehicleId || '') : '';
    document.getElementById('adLicense').value = existing ? (existing.license || '') : '';
    document.getElementById('adStatus').value = existing ? (existing.status || 'active') : 'active';

    modal.classList.add('show');
}
window.openAdminDriverModal = openAdminDriverModal;

function closeAdminDriverModal() {
    const modal = document.getElementById('adminDriverModal');
    if (modal) modal.classList.remove('show');
}
window.closeAdminDriverModal = closeAdminDriverModal;

function saveAdminDriver(event) {
    event.preventDefault();
    const id = document.getElementById('adId').value.trim();
    const name = document.getElementById('adName').value.trim();
    const rawPhone = document.getElementById('adPhone').value.trim();
    const role = document.getElementById('adRole').value || 'Fleet Driver';
    const vehicleId = document.getElementById('adVehicleId').value || '';
    const license = document.getElementById('adLicense').value.trim().toUpperCase();
    const status = document.getElementById('adStatus').value || 'active';

    if (!name) {
        showToast('Please enter driver or staff name', 'error');
        return;
    }

    let formattedPhone = '';
    if (rawPhone) {
        const digits = normalizeWhatsAppDigits(rawPhone);
        if (!digits) {
            showToast('Please enter a valid 10-digit WhatsApp/mobile number', 'error');
            document.getElementById('adPhone')?.focus();
            return;
        }
        formattedPhone = formatDisplayPhone(rawPhone);
    }

    const state = getManagedDriverState();
    const dup = state.items.find(d => normalizeDriverKey(d.name) === normalizeDriverKey(name) && String(d.id) !== String(id));
    if (dup) {
        showToast(`Driver "${name}" is already in your directory`, 'error');
        return;
    }

    let savedRecord;
    if (id) {
        const idx = state.items.findIndex(d => String(d.id) === String(id));
        if (idx !== -1) {
            savedRecord = { ...state.items[idx], name, phone: formattedPhone, role, vehicleId, license, status, updatedAt: new Date().toISOString() };
            state.items[idx] = savedRecord;
        }
    }
    if (!savedRecord) {
        savedRecord = { id: generateUUID(), name, phone: formattedPhone, role, vehicleId, license, status, updatedAt: new Date().toISOString() };
        state.items.push(savedRecord);
    }

    state.deletedNames = state.deletedNames.filter(dn => normalizeDriverKey(dn) !== normalizeDriverKey(name));
    saveManagedDriverState(state, true);
    populateDriverDropdowns();
    markOffscreenPagesDirty(currentPage);
    if (currentPage === 'admin') renderAdminSettings();

    closeAdminDriverModal();
    showToast(`${id ? 'Updated' : 'Added'} driver ${name}${formattedPhone ? ' (' + formattedPhone + ')' : ''}!`, 'success');
}
window.saveAdminDriver = saveAdminDriver;

function deleteAdminDriverById(driverId) {
    const state = getManagedDriverState();
    const target = state.items.find(d => String(d.id) === String(driverId));
    if (!target) return;

    const proceed = confirm(`Remove driver "${target.name}" from active directory?\n\nPast salary records and trips will stay safe.`);
    if (!proceed) return;

    state.items = state.items.filter(d => String(d.id) !== String(driverId));
    const lowName = normalizeDriverKey(target.name);
    if (lowName && !state.deletedNames.includes(lowName)) state.deletedNames.push(lowName);

    saveManagedDriverState(state, true);
    populateDriverDropdowns();
    markOffscreenPagesDirty(currentPage);
    if (currentPage === 'admin') renderAdminSettings();

    showToast(`Removed driver ${target.name}`, 'info');
}
window.deleteAdminDriverById = deleteAdminDriverById;

// Driver Salary Modal Controls
// ===== EMPLOYEE PHONE BOOK & WHATSAPP AUTO-NOTIFICATION ENGINE =====
const DEFAULT_WHATSAPP_CONFIG = {
    provider: 'wa_link', // 'wa_link' | 'webhook' | 'meta' | 'server'
    countryCode: '91',
    metaPhoneId: '',
    metaToken: '',
    metaTemplate: '',
    metaLang: 'en',
    webhookUrl: '',
    webhookSecret: '',
    serverUrl: ''
};

function escapeWaHtml(str) {
    return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function normalizeDriverKey(name) {
    return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeWhatsAppDigits(rawPhone, countryCode = '91') {
    const cleaned = String(rawPhone || '').replace(/\D/g, '').replace(/^0+/, '');
    if (!cleaned || cleaned.length < 7) return '';
    const cc = String(countryCode || '91').replace(/\D/g, '') || '91';
    if (cleaned.length === 10) return `${cc}${cleaned}`;
    return cleaned;
}

function formatDisplayPhone(rawPhone) {
    const raw = String(rawPhone || '').trim();
    if (!raw) return '';
    const digits = raw.replace(/\D/g, '');
    if (digits.length === 10) return `+91 ${digits}`;
    if (digits.length === 12 && digits.startsWith('91')) return `+91 ${digits.slice(2)}`;
    return raw;
}

function getEmployeePhoneBook() {
    const book = getStore(STORAGE_KEYS.employeePhones);
    return (book && typeof book === 'object' && !Array.isArray(book)) ? book : {};
}

function saveEmployeePhone(driverName, phone) {
    const key = normalizeDriverKey(driverName);
    const cleanPhone = String(phone || '').trim();
    if (!key || !cleanPhone) return;
    const book = getEmployeePhoneBook();
    const formatted = formatDisplayPhone(cleanPhone);
    const prev = book[key];
    if (prev && prev.phone === formatted && prev.name === driverName.trim()) return;
    book[key] = {
        name: String(driverName || '').trim(),
        phone: formatted,
        updatedAt: new Date().toISOString()
    };
    setStore(STORAGE_KEYS.employeePhones, book);
}

function getEmployeePhoneForName(driverName) {
    const key = normalizeDriverKey(driverName);
    if (!key) return '';
    const book = getEmployeePhoneBook();
    if (book[key] && book[key].phone) return book[key].phone;
    const salaries = typeof getDriverSalaries === 'function' ? getDriverSalaries() : [];
    const matched = salaries.find(s => normalizeDriverKey(s.driverName) === key && s.driverPhone);
    return matched ? matched.driverPhone : '';
}

function getSalaryMetaMap() {
    const meta = getStore(STORAGE_KEYS.salaryMeta);
    return (meta && typeof meta === 'object' && !Array.isArray(meta)) ? meta : {};
}

function saveSalaryWhatsAppMeta(salaryId, patch) {
    if (!salaryId) return;
    const meta = getSalaryMetaMap();
    meta[String(salaryId)] = {
        ...(meta[String(salaryId)] || {}),
        ...patch,
        updatedAt: new Date().toISOString()
    };
    setStore(STORAGE_KEYS.salaryMeta, meta);
}

function enrichSalaryWithPhoneMeta(salary) {
    if (!salary) return salary;
    const meta = getSalaryMetaMap()[String(salary.id)] || {};
    const bookPhone = getEmployeePhoneForName(salary.driverName);
    const driverPhone = salary.driverPhone || meta.driverPhone || bookPhone || '';
    const whatsappSent = Boolean(salary.whatsappSent || meta.whatsappSent);
    const whatsappSentAt = salary.whatsappSentAt || meta.whatsappSentAt || '';
    const whatsappProvider = salary.whatsappProvider || meta.whatsappProvider || '';
    return {
        ...salary,
        driverPhone,
        whatsappSent,
        whatsappSentAt,
        whatsappProvider
    };
}

function getWhatsAppConfig() {
    const saved = getStore(STORAGE_KEYS.whatsappConfig);
    return {
        ...DEFAULT_WHATSAPP_CONFIG,
        ...(saved && typeof saved === 'object' ? saved : {})
    };
}

function getSafeWhatsAppConfigForCloud(cfg = getWhatsAppConfig()) {
    return {
        provider: cfg.provider || 'wa_link',
        countryCode: cfg.countryCode || '91',
        metaPhoneId: cfg.metaPhoneId || '',
        metaTemplate: cfg.metaTemplate || '',
        metaLang: cfg.metaLang || 'en',
        webhookUrl: cfg.webhookUrl || '',
        serverUrl: cfg.serverUrl || '',
        updatedAt: new Date().toISOString()
    };
}

function saveWhatsAppConfig(partialCfg, syncToCloud = true) {
    const next = { ...getWhatsAppConfig(), ...partialCfg };
    setStore(STORAGE_KEYS.whatsappConfig, next);
    if (syncToCloud && typeof isSupabaseConnected !== 'undefined' && isSupabaseConnected) {
        syncSalaryWhatsAppSettingsToSupabase();
    }
    return next;
}

function buildSalaryWhatsAppMessage(salary) {
    const name = (salary.driverName || 'Employee').trim();
    const amtNum = parseFloat(salary.amount) || 0;
    const amtFormatted = amtNum.toLocaleString('en-IN');
    const statusLabel = (salary.status || 'paid').toUpperCase() === 'UNPAID' ? 'Pending / Unpaid' : 'Paid';
    const dateText = salary.date ? formatDate(salary.date) : new Date().toLocaleDateString('en-IN');
    const v = salary.vehicleId ? getVehicleById(salary.vehicleId) : null;
    const vehicleLabel = v ? getVehicleDisplay(v) : (salary.vehicleLabel || '');

    const lines = [
        `Hello *${name}*,`,
        ``,
        `Your salary has been added in *Sri Moorthy Transport*.`,
        ``,
        `Amount: Rs.${amtFormatted}`,
        `Status: ${statusLabel}`,
        `Date: ${dateText}`
    ];
    if (vehicleLabel) lines.push(`Vehicle: ${vehicleLabel}`);
    if (salary.notes && String(salary.notes).trim()) lines.push(`Note: ${String(salary.notes).trim()}`);
    lines.push(``);
    lines.push(`Thank you!`, `- Sri Moorthy Transport`);
    return lines.join('\n');
}

function buildSalaryWhatsAppUrl(salary, countryCode) {
    const cfg = getWhatsAppConfig();
    const digits = normalizeWhatsAppDigits(salary.driverPhone, countryCode || cfg.countryCode);
    if (!digits) return { digits: '', waUrl: '', message: '' };
    const message = buildSalaryWhatsAppMessage(salary);
    const waUrl = `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
    return { digits, waUrl, message };
}

function copyWhatsAppMessageText(encodedMsg) {
    const text = decodeURIComponent(encodedMsg || '');
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
            showToast('WhatsApp message copied to clipboard', 'success');
        }).catch(() => fallbackCopyText(text));
    } else {
        fallbackCopyText(text);
    }
}
window.copyWhatsAppMessageText = copyWhatsAppMessageText;

function fallbackCopyText(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); showToast('Message copied to clipboard', 'success'); } catch (_) {}
    ta.remove();
}

function getWhatsAppModeDisplayName(provider) {
    const map = {
        wa_link: 'Instant WhatsApp',
        webhook: 'Webhook API',
        meta: 'Meta Cloud API',
        server: 'Backend API'
    };
    return map[provider] || 'Instant WhatsApp';
}

function updateDsSubmitButtonLabel() {
    const submitBtn = document.getElementById('dsSubmitBtn');
    const autoSendEl = document.getElementById('dsAutoSendWhatsApp');
    const phoneEl = document.getElementById('dsDriverPhone');
    const badgeEl = document.getElementById('dsWaModeBadge');
    const subtextEl = document.getElementById('dsWaSubtext');
    const cfg = getWhatsAppConfig();

    if (badgeEl) badgeEl.textContent = getWhatsAppModeDisplayName(cfg.provider);

    const hasValidPhone = Boolean(phoneEl && normalizeWhatsAppDigits(phoneEl.value, cfg.countryCode));
    const autoEnabled = autoSendEl ? autoSendEl.checked : true;

    if (subtextEl) {
        if (!hasValidPhone) {
            subtextEl.textContent = 'Enter employee phone number above to auto-send WhatsApp alert';
        } else if (cfg.provider === 'wa_link') {
            subtextEl.textContent = 'Opens WhatsApp ready to send immediately after Save';
        } else {
            subtextEl.textContent = `Sends automatically via ${getWhatsAppModeDisplayName(cfg.provider)} on Save`;
        }
    }

    if (submitBtn) {
        submitBtn.textContent = (autoEnabled && hasValidPhone)
            ? '💬 Save & Send WhatsApp'
            : 'Save Driver Salary';
    }
}
window.updateDsSubmitButtonLabel = updateDsSubmitButtonLabel;

function syncPhoneInputForDriverName(driverName, forceOverwrite = false) {
    const phoneEl = document.getElementById('dsDriverPhone');
    const hintEl = document.getElementById('dsPhoneSavedHint');
    if (!phoneEl) return;
    const savedPhone = getEmployeePhoneForName(driverName);
    const prevAutoDriver = phoneEl.dataset.autoDriver || '';
    const currKey = normalizeDriverKey(driverName);

    if (forceOverwrite || !phoneEl.value.trim() || (prevAutoDriver && prevAutoDriver !== currKey)) {
        phoneEl.value = savedPhone || '';
        phoneEl.dataset.autoDriver = savedPhone ? currKey : '';
    }
    if (hintEl) {
        if (savedPhone) {
            hintEl.textContent = `📞 Saved: ${savedPhone}`;
            hintEl.classList.add('is-saved');
        } else {
            hintEl.textContent = 'Auto-saved per employee';
            hintEl.classList.remove('is-saved');
        }
    }
    updateDsSubmitButtonLabel();
}

function onDsDriverPhoneInput(val) {
    const phoneEl = document.getElementById('dsDriverPhone');
    const hintEl = document.getElementById('dsPhoneSavedHint');
    if (phoneEl) delete phoneEl.dataset.autoDriver;
    const digits = normalizeWhatsAppDigits(val);
    if (hintEl) {
        if (!String(val || '').trim()) {
            hintEl.textContent = 'Auto-saved per employee';
            hintEl.classList.remove('is-saved');
        } else if (digits) {
            hintEl.textContent = `WhatsApp ready (+${digits})`;
            hintEl.classList.add('is-saved');
        } else {
            hintEl.textContent = 'Enter at least 10 digits';
            hintEl.classList.remove('is-saved');
        }
    }
    updateDsSubmitButtonLabel();
}
window.onDsDriverPhoneInput = onDsDriverPhoneInput;

function populateDriverSuggestions() {
    const listEl = document.getElementById('dsDriverSuggestions');
    if (!listEl) return;
    const names = new Set(['Kumar', 'Thanda Padi', 'Sabari']);
    const book = getEmployeePhoneBook();
    Object.values(book).forEach(entry => {
        if (entry && entry.name) names.add(entry.name);
    });
    if (typeof getDriverSalaries === 'function') {
        getDriverSalaries().forEach(s => {
            if (s && s.driverName) names.add(s.driverName.trim());
        });
    }
    listEl.innerHTML = Array.from(names)
        .filter(Boolean)
        .sort()
        .map(name => {
            const p = getEmployeePhoneForName(name);
            return `<option value="${escapeWaHtml(name)}">${p ? escapeWaHtml(p) : ''}</option>`;
        }).join('');
}

function showWhatsAppActionToast(record, waUrl, message, prefixText) {
    const encodedMsg = encodeURIComponent(message || '');
    const safeUrl = escapeWaHtml(waUrl);
    const safePhone = escapeWaHtml(record.driverPhone || '');
    const safeName = escapeWaHtml(record.driverName || 'Employee');
    const actionsHtml = `
        <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="toast-wa-btn">Open WhatsApp</a>
        <button type="button" class="toast-copy-btn" onclick="copyWhatsAppMessageText('${encodedMsg}')">Copy Msg</button>
    `;
    showToast(`${prefixText || 'WhatsApp salary alert ready for'} <strong>${safeName}</strong> (${safePhone})`, 'success', 9000, actionsHtml);
}

function markSalaryWhatsAppDelivered(record, providerName) {
    const nowIso = new Date().toISOString();
    record.whatsappSent = true;
    record.whatsappSentAt = nowIso;
    record.whatsappProvider = providerName || 'wa_link';
    saveSalaryWhatsAppMeta(record.id, {
        driverPhone: record.driverPhone || '',
        whatsappSent: true,
        whatsappSentAt: nowIso,
        whatsappProvider: record.whatsappProvider
    });
    const list = getDriverSalaries();
    const idx = list.findIndex(item => item.id === record.id);
    if (idx !== -1) {
        list[idx] = { ...list[idx], ...record };
        saveDriverSalaries(list);
    }
    if (typeof isSupabaseConnected !== 'undefined' && isSupabaseConnected) {
        uploadDriverSalaryToSupabase(record);
        syncSalaryWhatsAppSettingsToSupabase();
    }
    if (typeof filterBills === 'function') filterBills();
    if (typeof renderReports === 'function') renderReports();
}

async function dispatchSalaryWhatsAppBackground(record, cfg = getWhatsAppConfig()) {
    const { digits, waUrl, message } = buildSalaryWhatsAppUrl(record, cfg.countryCode);
    if (!digits) return { sentViaApi: false, reason: 'invalid_phone' };

    try {
        if (cfg.provider === 'meta' && cfg.metaPhoneId && cfg.metaToken) {
            const payload = cfg.metaTemplate
                ? {
                    messaging_product: 'whatsapp',
                    to: digits,
                    type: 'template',
                    template: { name: cfg.metaTemplate, language: { code: cfg.metaLang || 'en' } }
                }
                : {
                    messaging_product: 'whatsapp',
                    to: digits,
                    type: 'text',
                    text: { preview_url: false, body: message }
                };
            const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.metaPhoneId)}/messages`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${cfg.metaToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok) {
                markSalaryWhatsAppDelivered(record, 'meta');
                showToast(`WhatsApp salary alert automatically sent to ${record.driverName} (${record.driverPhone})!`, 'success', 5000);
                return { sentViaApi: true, provider: 'meta', data };
            }
            throw new Error(data?.error?.message || `Meta API HTTP ${res.status}`);
        }

        if (cfg.provider === 'webhook' && cfg.webhookUrl) {
            const headers = { 'Content-Type': 'application/json' };
            if (cfg.webhookSecret) {
                headers['Authorization'] = cfg.webhookSecret.toLowerCase().startsWith('bearer ')
                    ? cfg.webhookSecret
                    : `Bearer ${cfg.webhookSecret}`;
            }
            const res = await fetch(cfg.webhookUrl, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    event: 'salary_added',
                    salaryId: record.id,
                    driverName: record.driverName,
                    driverPhone: digits,
                    displayPhone: record.driverPhone,
                    amount: record.amount,
                    date: record.date,
                    status: record.status,
                    notes: record.notes || '',
                    message
                })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok) {
                markSalaryWhatsAppDelivered(record, 'webhook');
                showToast(`WhatsApp salary alert automatically sent to ${record.driverName} (${record.driverPhone})!`, 'success', 5000);
                return { sentViaApi: true, provider: 'webhook', data };
            }
            throw new Error(data?.error || `Webhook HTTP ${res.status}`);
        }

        if (cfg.provider === 'server') {
            const base = (cfg.serverUrl || '').trim().replace(/\/+$/, '');
            const endpoint = base ? `${base}/api/whatsapp/send-salary` : '/api/whatsapp/send-salary';
            const v = record.vehicleId ? getVehicleById(record.vehicleId) : null;
            const res = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    salaryId: record.id,
                    driverName: record.driverName,
                    driverPhone: digits,
                    amount: record.amount,
                    date: record.date,
                    status: record.status,
                    vehicleLabel: v ? getVehicleDisplay(v) : '',
                    notes: record.notes || '',
                    message
                })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.sentViaApi) {
                markSalaryWhatsAppDelivered(record, data.provider || 'server');
                showToast(`WhatsApp salary alert automatically sent to ${record.driverName} via ${data.provider}!`, 'success', 5000);
                return { sentViaApi: true, provider: data.provider || 'server', data };
            }
            if (res.ok && data.waUrl) {
                showWhatsAppActionToast(record, data.waUrl, message, 'Backend ready — tap to send WhatsApp for');
                return { sentViaApi: false, waUrl: data.waUrl };
            }
            throw new Error(data?.error || `Server HTTP ${res.status}`);
        }
    } catch (err) {
        console.warn('WhatsApp API background send fallback:', err);
        showWhatsAppActionToast(record, waUrl, message, `API unavailable (${err.message}). Tap to send WhatsApp for`);
        return { sentViaApi: false, error: err.message, waUrl };
    }

    showWhatsAppActionToast(record, waUrl, message, 'WhatsApp ready for');
    return { sentViaApi: false, waUrl };
}

function sendSalaryWhatsAppById(salaryId, fallbackName) {
    const salaries = getDriverSalaries();
    const raw = salaries.find(s => String(s.id) === String(salaryId));
    if (!raw) {
        if (fallbackName) openDriverSalaryModal('', fallbackName);
        return;
    }
    const record = enrichSalaryWithPhoneMeta(raw);
    const cfg = getWhatsAppConfig();
    const { digits, waUrl, message } = buildSalaryWhatsAppUrl(record, cfg.countryCode);

    if (!digits) {
        openDriverSalaryModal(record.id);
        setTimeout(() => {
            const p = document.getElementById('dsDriverPhone');
            if (p) p.focus();
        }, 120);
        showToast(`Please add ${record.driverName}'s WhatsApp number to send notification`, 'info');
        return;
    }

    if (cfg.provider === 'wa_link' || (cfg.provider === 'meta' && (!cfg.metaPhoneId || !cfg.metaToken)) || (cfg.provider === 'webhook' && !cfg.webhookUrl)) {
        const win = window.open(waUrl, '_blank', 'noopener,noreferrer');
        markSalaryWhatsAppDelivered(record, 'wa_link');
        showWhatsAppActionToast(record, waUrl, message, win ? 'Opened WhatsApp for' : 'Tap to send WhatsApp to');
    } else {
        showToast(`Sending WhatsApp salary alert to ${record.driverName}...`, 'info', 2500);
        dispatchSalaryWhatsAppBackground(record, cfg);
    }
}
window.sendSalaryWhatsAppById = sendSalaryWhatsAppById;

function resendCurrentSalaryWhatsApp() {
    const id = document.getElementById('dsId')?.value;
    const driverName = document.getElementById('dsDriverName')?.value.trim();
    const driverPhone = document.getElementById('dsDriverPhone')?.value.trim();
    const amount = parseFloat(document.getElementById('dsAmount')?.value) || 0;
    const date = document.getElementById('dsDate')?.value || new Date().toISOString().split('T')[0];
    const vehicleId = document.getElementById('dsVehicle')?.value || '';
    const status = document.getElementById('dsStatus')?.value || 'paid';
    const notes = document.getElementById('dsNotes')?.value.trim() || '';

    if (!driverName) { showToast('Enter driver name first', 'error'); return; }
    if (amount <= 0) { showToast('Enter valid salary amount first', 'error'); return; }

    const cfg = getWhatsAppConfig();
    if (!normalizeWhatsAppDigits(driverPhone, cfg.countryCode)) {
        showToast('Enter a valid employee WhatsApp number first', 'error');
        document.getElementById('dsDriverPhone')?.focus();
        return;
    }
    saveEmployeePhone(driverName, driverPhone);

    const record = { id: id || generateUUID(), driverName, driverPhone: formatDisplayPhone(driverPhone), amount, date, vehicleId, status, notes };
    const { waUrl, message } = buildSalaryWhatsAppUrl(record, cfg.countryCode);

    if (cfg.provider === 'wa_link' || (cfg.provider === 'meta' && (!cfg.metaPhoneId || !cfg.metaToken)) || (cfg.provider === 'webhook' && !cfg.webhookUrl)) {
        const win = window.open(waUrl, '_blank', 'noopener,noreferrer');
        if (id) markSalaryWhatsAppDelivered(record, 'wa_link');
        showWhatsAppActionToast(record, waUrl, message, win ? 'Opened WhatsApp for' : 'Tap to send WhatsApp to');
    } else {
        dispatchSalaryWhatsAppBackground(record, cfg);
    }
}
window.resendCurrentSalaryWhatsApp = resendCurrentSalaryWhatsApp;

function toggleWhatsAppProviderFields(provider) {
    const metaEl = document.getElementById('waMetaFields');
    const hookEl = document.getElementById('waWebhookFields');
    const srvEl = document.getElementById('waServerFields');
    if (metaEl) metaEl.style.display = provider === 'meta' ? 'block' : 'none';
    if (hookEl) hookEl.style.display = provider === 'webhook' ? 'block' : 'none';
    if (srvEl) srvEl.style.display = provider === 'server' ? 'block' : 'none';
    if (provider === 'server') probeWhatsAppServerStatus();
}
window.toggleWhatsAppProviderFields = toggleWhatsAppProviderFields;

async function probeWhatsAppServerStatus() {
    const pill = document.getElementById('waServerStatusPill');
    if (!pill) return;
    const base = (document.getElementById('waServerUrl')?.value || getWhatsAppConfig().serverUrl || '').trim().replace(/\/+$/, '');
    const endpoint = base ? `${base}/api/whatsapp/status` : '/api/whatsapp/status';
    pill.textContent = 'Checking backend server WhatsApp API status...';
    try {
        const res = await fetch(endpoint);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        pill.textContent = data.apiConfigured
            ? `Backend online — active provider: ${data.provider.toUpperCase()} (silent auto-send ready)`
            : 'Backend online — no server API key in .env yet (falls back to wa.me link)';
    } catch (_) {
        pill.textContent = 'No Node backend detected on this origin (static site uses Instant WhatsApp / Webhook / Meta)';
    }
}

function openWhatsAppConfigModal() {
    const modal = document.getElementById('whatsappConfigModal');
    if (!modal) return;
    const cfg = getWhatsAppConfig();
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
    setVal('waProviderSelect', cfg.provider || 'wa_link');
    setVal('waCountryCode', cfg.countryCode || '91');
    setVal('waMetaPhoneId', cfg.metaPhoneId);
    setVal('waMetaToken', cfg.metaToken);
    setVal('waMetaTemplate', cfg.metaTemplate);
    setVal('waMetaLang', cfg.metaLang || 'en');
    setVal('waWebhookUrl', cfg.webhookUrl);
    setVal('waWebhookSecret', cfg.webhookSecret);
    setVal('waServerUrl', cfg.serverUrl);
    toggleWhatsAppProviderFields(cfg.provider || 'wa_link');
    modal.classList.add('show');
}
window.openWhatsAppConfigModal = openWhatsAppConfigModal;

function closeWhatsAppConfigModal() {
    const modal = document.getElementById('whatsappConfigModal');
    if (modal) modal.classList.remove('show');
}
window.closeWhatsAppConfigModal = closeWhatsAppConfigModal;

function saveWhatsAppConfigForm(event) {
    event.preventDefault();
    const getVal = (id) => (document.getElementById(id)?.value || '').trim();
    const provider = getVal('waProviderSelect') || 'wa_link';
    const countryCode = getVal('waCountryCode').replace(/\D/g, '') || '91';
    const nextCfg = {
        provider,
        countryCode,
        metaPhoneId: getVal('waMetaPhoneId'),
        metaToken: getVal('waMetaToken'),
        metaTemplate: getVal('waMetaTemplate'),
        metaLang: getVal('waMetaLang') || 'en',
        webhookUrl: getVal('waWebhookUrl'),
        webhookSecret: getVal('waWebhookSecret'),
        serverUrl: getVal('waServerUrl')
    };
    saveWhatsAppConfig(nextCfg, true);
    updateDsSubmitButtonLabel();
    closeWhatsAppConfigModal();
    showToast(`WhatsApp delivery mode set to ${getWhatsAppModeDisplayName(provider)}!`, 'success');
}
window.saveWhatsAppConfigForm = saveWhatsAppConfigForm;

function testWhatsAppDispatch() {
    const rawTestPhone = document.getElementById('waTestPhone')?.value.trim();
    const getVal = (id) => (document.getElementById(id)?.value || '').trim();
    const tempCfg = {
        provider: getVal('waProviderSelect') || 'wa_link',
        countryCode: getVal('waCountryCode').replace(/\D/g, '') || '91',
        metaPhoneId: getVal('waMetaPhoneId'),
        metaToken: getVal('waMetaToken'),
        metaTemplate: getVal('waMetaTemplate'),
        metaLang: getVal('waMetaLang') || 'en',
        webhookUrl: getVal('waWebhookUrl'),
        webhookSecret: getVal('waWebhookSecret'),
        serverUrl: getVal('waServerUrl')
    };
    const digits = normalizeWhatsAppDigits(rawTestPhone, tempCfg.countryCode);
    if (!digits) {
        showToast('Enter a valid phone number in Quick Test Delivery', 'error');
        return;
    }
    const sampleRecord = {
        id: 'test-' + Date.now(),
        driverName: 'Test Employee',
        driverPhone: formatDisplayPhone(rawTestPhone),
        amount: 1500,
        date: new Date().toISOString().split('T')[0],
        status: 'paid',
        notes: 'WhatsApp salary alert test'
    };
    const { waUrl, message } = buildSalaryWhatsAppUrl(sampleRecord, tempCfg.countryCode);
    if (tempCfg.provider === 'wa_link') {
        const win = window.open(waUrl, '_blank', 'noopener,noreferrer');
        showWhatsAppActionToast(sampleRecord, waUrl, message, win ? 'Opened WhatsApp test for' : 'Tap to test WhatsApp for');
    } else {
        dispatchSalaryWhatsAppBackground(sampleRecord, tempCfg);
    }
}
window.testWhatsAppDispatch = testWhatsAppDispatch;

async function syncSalaryWhatsAppSettingsToSupabase() {
    if (!isSupabaseConnected || !hasRelationalTables) return;
    try {
        const rows = [
            { key: 'employee_phones', value: getEmployeePhoneBook(), updated_at: new Date().toISOString() },
            { key: 'salary_meta', value: getSalaryMetaMap(), updated_at: new Date().toISOString() },
            { key: 'whatsapp_config', value: getSafeWhatsAppConfigForCloud(), updated_at: new Date().toISOString() },
            { key: 'admin_drivers', value: getManagedDriverState(), updated_at: new Date().toISOString() },
            { key: 'deleted_vehicles', value: getDeletedVehicleTokens(), updated_at: new Date().toISOString() }
        ];
        await supabaseUpsertTable('app_settings', rows, 'key');
    } catch (e) {
        console.warn('WhatsApp/Admin app_settings sync warning:', e);
    }
}

async function pullSalaryWhatsAppSettingsFromSupabase() {
    if (!isSupabaseConnected) return;
    try {
        const { url, key } = getSupabaseActiveCredentials();
        const res = await supabaseRestSelect(url, key, 'app_settings', 'select=key,value&key=in.(employee_phones,salary_meta,whatsapp_config,admin_drivers,deleted_vehicles)');
        if (!res.error && Array.isArray(res.data)) {
            res.data.forEach(item => {
                if (!item || !item.key || item.value == null) return;
                if (item.key === 'employee_phones' && typeof item.value === 'object') {
                    const merged = { ...item.value, ...getEmployeePhoneBook() };
                    Object.keys(item.value).forEach(k => {
                        const cloudItem = item.value[k];
                        const localItem = merged[k];
                        if (cloudItem && (!localItem || (cloudItem.updatedAt || '') > (localItem.updatedAt || ''))) {
                            merged[k] = cloudItem;
                        }
                    });
                    setStore(STORAGE_KEYS.employeePhones, merged);
                } else if (item.key === 'salary_meta' && typeof item.value === 'object') {
                    const merged = { ...item.value, ...getSalaryMetaMap() };
                    Object.keys(item.value).forEach(k => {
                        const cloudItem = item.value[k];
                        const localItem = merged[k];
                        if (cloudItem && (!localItem || (cloudItem.updatedAt || '') > (localItem.updatedAt || ''))) {
                            merged[k] = cloudItem;
                        }
                    });
                    setStore(STORAGE_KEYS.salaryMeta, merged);
                } else if (item.key === 'whatsapp_config' && typeof item.value === 'object') {
                    const localCfg = getWhatsAppConfig();
                    setStore(STORAGE_KEYS.whatsappConfig, {
                        ...item.value,
                        metaToken: localCfg.metaToken || '',
                        webhookSecret: localCfg.webhookSecret || ''
                    });
                } else if (item.key === 'admin_drivers' && typeof item.value === 'object') {
                    const localState = getManagedDriverState();
                    if ((item.value.updatedAt || '') > (localState.updatedAt || '') || localState.items.length === 0) {
                        setStore(STORAGE_KEYS.drivers, {
                            items: Array.isArray(item.value.items) ? item.value.items : [],
                            deletedNames: Array.isArray(item.value.deletedNames) ? item.value.deletedNames : [],
                            updatedAt: item.value.updatedAt || new Date().toISOString()
                        });
                    }
                } else if (item.key === 'deleted_vehicles' && Array.isArray(item.value)) {
                    const combined = Array.from(new Set([...getDeletedVehicleTokens(), ...item.value]));
                    setStore(STORAGE_KEYS.deletedVehicles, combined);
                }
            });
            populateDriverDropdowns();
        }
    } catch (e) {
        console.warn('WhatsApp/Admin app_settings pull warning:', e);
    }
}

function openDriverSalaryModal(salaryId, prefillDriverName) {
    const modal = document.getElementById('driverSalaryModal');
    if (!modal) return;
    renderModalDriverCards();
    populateDriverSuggestions();
    if (!modal.dataset.waWired) {
        modal.dataset.waWired = '1';
        modal.addEventListener('click', (e) => {
            if (e.target.closest('.driver-checkbox-card, .driver-select-chk-input')) {
                setTimeout(() => {
                    const nameVal = document.getElementById('dsDriverName')?.value || '';
                    syncPhoneInputForDriverName(nameVal, false);
                }, 0);
            }
        });
        const nameInput = document.getElementById('dsDriverName');
        if (nameInput) {
            nameInput.addEventListener('input', () => {
                syncPhoneInputForDriverName(nameInput.value, false);
            });
        }
    }

    // Keep vehicle dropdown synced with latest Admin Vehicles
    populateVehicleDropdowns();
    const autoSendEl = document.getElementById('dsAutoSendWhatsApp');
    const resendBtn = document.getElementById('dsResendWaBtn');

    if (salaryId) {
        const salaries = getDriverSalaries();
        const rawItem = salaries.find(s => s.id === salaryId);
        if (rawItem) {
            const item = enrichSalaryWithPhoneMeta(rawItem);
            document.getElementById('driverSalaryModalTitle').textContent = 'Edit Driver Salary';
            document.getElementById('dsId').value = item.id;
            document.getElementById('dsDriverName').value = item.driverName || '';
            const phoneEl = document.getElementById('dsDriverPhone');
            if (phoneEl) {
                delete phoneEl.dataset.autoDriver;
                phoneEl.value = item.driverPhone || '';
                onDsDriverPhoneInput(phoneEl.value);
            }
            document.getElementById('dsAmount').value = item.amount || '';
            document.getElementById('dsDate').value = item.date || new Date().toISOString().split('T')[0];
            document.getElementById('dsVehicle').value = item.vehicleId || '';
            document.getElementById('dsNotes').value = item.notes || '';
            if (autoSendEl) autoSendEl.checked = !item.whatsappSent;
            if (resendBtn) resendBtn.style.display = 'inline-flex';
            setDsStatus(item.status || 'paid');
            highlightPrimaryDriverCard(item.driverName || '');
            const delBtn = document.getElementById('dsDeleteBtn');
            if (delBtn) delBtn.style.display = 'inline-flex';
            updateDsSubmitButtonLabel();
            modal.classList.add('show');
            return;
        }
    }

    // New Driver Salary
    document.getElementById('driverSalaryModalTitle').textContent = 'Add Driver Salary';
    document.getElementById('dsId').value = '';
    document.getElementById('dsDate').value = new Date().toISOString().split('T')[0];
    document.getElementById('dsAmount').value = '';
    document.getElementById('dsNotes').value = '';
    if (autoSendEl) autoSendEl.checked = true;
    if (resendBtn) resendBtn.style.display = 'none';
    const phoneEl = document.getElementById('dsDriverPhone');
    if (phoneEl) {
        delete phoneEl.dataset.autoDriver;
        phoneEl.value = '';
    }
    setDsStatus('paid');
    const delBtn = document.getElementById('dsDeleteBtn');
    if (delBtn) delBtn.style.display = 'none';

    if (prefillDriverName) {
        selectPrimaryDriver(prefillDriverName);
        syncPhoneInputForDriverName(prefillDriverName, true);
    } else {
        document.getElementById('dsDriverName').value = '';
        highlightPrimaryDriverCard('');
        syncPhoneInputForDriverName('', true);
    }

    modal.classList.add('show');
}
window.openDriverSalaryModal = openDriverSalaryModal;

function openDriverSalaryModalWith(driverName) {
    openDriverSalaryModal(null, driverName);
}
window.openDriverSalaryModalWith = openDriverSalaryModalWith;

function closeDriverSalaryModal() {
    const modal = document.getElementById('driverSalaryModal');
    if (modal) modal.classList.remove('show');
}
window.closeDriverSalaryModal = closeDriverSalaryModal;

function highlightPrimaryDriverCard(name) {
    const clean = (name || '').trim().toLowerCase();
    document.querySelectorAll('#dsPrimaryDriversGrid .driver-checkbox-card').forEach(card => {
        const cardName = (card.getAttribute('data-driver-name') || '').trim().toLowerCase();
        const isMatched = Boolean(clean && cardName === clean);
        card.classList.toggle('active', isMatched);
        const chk = card.querySelector('.driver-select-chk-input');
        if (chk) chk.checked = isMatched;
    });
}
window.highlightPrimaryDriverCard = highlightPrimaryDriverCard;

function onDriverCheckboxToggle(name, isChecked) {
    const input = document.getElementById('dsDriverName');
    if (!input) return;

    if (isChecked) {
        input.value = name;
        highlightPrimaryDriverCard(name);
        if (typeof syncPhoneInputForDriverName === 'function') syncPhoneInputForDriverName(name, true);
        const amtInput = document.getElementById('dsAmount');
        if (amtInput) {
            amtInput.focus();
            amtInput.select();
        }
        showToast(`Driver selected: ${name}`, 'info');
    } else {
        if (input.value.trim().toLowerCase() === name.trim().toLowerCase()) {
            input.value = '';
            highlightPrimaryDriverCard('');
            if (typeof syncPhoneInputForDriverName === 'function') syncPhoneInputForDriverName('', true);
        }
    }
}
window.onDriverCheckboxToggle = onDriverCheckboxToggle;

function onDriverCardClick(name, event) {
    if (event && event.target && event.target.tagName === 'INPUT') return;
    const input = document.getElementById('dsDriverName');
    const currentName = input ? input.value.trim().toLowerCase() : '';
    const clickedName = name.trim().toLowerCase();

    if (currentName === clickedName) {
        onDriverCheckboxToggle(name, false);
    } else {
        onDriverCheckboxToggle(name, true);
    }
}
window.onDriverCardClick = onDriverCardClick;

function selectPrimaryDriver(name) {
    onDriverCheckboxToggle(name, true);
}
window.selectPrimaryDriver = selectPrimaryDriver;

function onDsDriverNameTyped(val) {
    highlightPrimaryDriverCard(val);
}
window.onDsDriverNameTyped = onDsDriverNameTyped;

function setDsAmount(amt) {
    const amtInput = document.getElementById('dsAmount');
    if (amtInput) {
        amtInput.value = parseFloat(amt).toFixed(2);
        showToast(`Amount set to ${formatCurrency(amt)}`, 'info');
    }
}
window.setDsAmount = setDsAmount;

function setDsStatus(status) {
    const hidden = document.getElementById('dsStatus');
    if (hidden) hidden.value = status;
    const btnPaid = document.getElementById('btnDsPaid');
    const btnUnpaid = document.getElementById('btnDsUnpaid');
    if (btnPaid && btnUnpaid) {
        if (status === 'unpaid') {
            btnPaid.classList.remove('active');
            btnUnpaid.classList.add('active');
        } else {
            btnPaid.classList.add('active');
            btnUnpaid.classList.remove('active');
        }
    }
}
window.setDsStatus = setDsStatus;

function saveDriverSalary(event) {
    event.preventDefault();
    const id = document.getElementById('dsId').value;
    const driverName = document.getElementById('dsDriverName').value.trim();
    const rawPhone = document.getElementById('dsDriverPhone') ? document.getElementById('dsDriverPhone').value.trim() : '';
    const autoSendEl = document.getElementById('dsAutoSendWhatsApp');
    const shouldAutoSend = autoSendEl ? autoSendEl.checked : true;
    const amount = parseFloat(document.getElementById('dsAmount').value) || 0;
    const date = document.getElementById('dsDate').value;
    const vehicleId = document.getElementById('dsVehicle').value;
    const status = document.getElementById('dsStatus').value || 'paid';
    const notes = document.getElementById('dsNotes').value.trim();
    const cfg = getWhatsAppConfig();

    if (!driverName) {
        showToast('Please select or enter a driver name', 'error');
        return;
    }
    if (amount <= 0) {
        showToast('Please enter a valid salary amount', 'error');
        return;
    }

    let formattedPhone = '';
    let waDigits = '';
    if (rawPhone) {
        waDigits = normalizeWhatsAppDigits(rawPhone, cfg.countryCode);
        if (!waDigits) {
            showToast('Please enter a valid 10-digit employee phone number for WhatsApp', 'error');
            document.getElementById('dsDriverPhone')?.focus();
            return;
        }
        formattedPhone = formatDisplayPhone(rawPhone);
    }

    const salaries = getDriverSalaries();
    let record;
    if (id) {
        const index = salaries.findIndex(s => s.id === id);
        if (index !== -1) {
            record = {
                ...salaries[index],
                driverName,
                driverPhone: formattedPhone,
                amount,
                date,
                vehicleId,
                status,
                notes,
                updatedAt: new Date().toISOString()
            };
            salaries[index] = record;
        }
    } else {
        record = {
            id: generateUUID(),
            driverName,
            driverPhone: formattedPhone,
            amount,
            date,
            vehicleId,
            status,
            notes,
            whatsappSent: false,
            whatsappSentAt: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
        salaries.unshift(record);
    }

    if (formattedPhone) {
        saveEmployeePhone(driverName, formattedPhone);
        saveSalaryWhatsAppMeta(record.id, { driverPhone: formattedPhone });
    } else {
        saveSalaryWhatsAppMeta(record.id, { driverPhone: '' });
    }

    // Trigger WhatsApp synchronously inside Submit user gesture for turnkey wa.me mode
    let syncWaInfo = null;
    const useBackgroundApi = Boolean(
        shouldAutoSend &&
        waDigits &&
        (
            (cfg.provider === 'meta' && cfg.metaPhoneId && cfg.metaToken) ||
            (cfg.provider === 'webhook' && cfg.webhookUrl) ||
            cfg.provider === 'server'
        )
    );

    if (shouldAutoSend && waDigits && !useBackgroundApi) {
        syncWaInfo = buildSalaryWhatsAppUrl(record, cfg.countryCode);
        const waWindow = window.open(syncWaInfo.waUrl, '_blank', 'noopener,noreferrer');
        syncWaInfo.openedWindow = Boolean(waWindow);
        record.whatsappSent = true;
        record.whatsappSentAt = new Date().toISOString();
        record.whatsappProvider = 'wa_link';
        const idx = salaries.findIndex(s => s.id === record.id);
        if (idx !== -1) salaries[idx] = record;
        saveSalaryWhatsAppMeta(record.id, {
            driverPhone: formattedPhone,
            whatsappSent: true,
            whatsappSentAt: record.whatsappSentAt,
            whatsappProvider: 'wa_link'
        });
    }

    saveDriverSalaries(salaries);

    // Sync to Supabase & dispatch background WhatsApp API immediately in parallel with button feedback
    if (typeof isSupabaseConnected !== 'undefined' && isSupabaseConnected) {
        uploadDriverSalaryToSupabase(record);
        syncSalaryWhatsAppSettingsToSupabase();
    }
    if (shouldAutoSend && waDigits && useBackgroundApi) {
        dispatchSalaryWhatsAppBackground(record, cfg);
    }

    const submitBtn = (event && event.target) ? event.target.querySelector('button[type="submit"]') : document.querySelector('#driverSalaryForm button[type="submit"]');
    animateButtonSuccess(submitBtn, '✓ Saved Successfully!', () => {
        closeDriverSalaryModal();
        showToast(`Driver salary for ${driverName} (${formatCurrency(amount)}) saved as ${status.toUpperCase()}! ✅`, 'success');

        if (shouldAutoSend && waDigits && !useBackgroundApi && syncWaInfo) {
            showWhatsAppActionToast(
                record,
                syncWaInfo.waUrl,
                syncWaInfo.message,
                syncWaInfo.openedWindow
                    ? 'WhatsApp opened automatically for'
                    : 'Popup blocked — tap Open WhatsApp to send alert to'
            );
        }

        // Refresh UI
        renderReports();
        renderDashboard();
        if (typeof filterBills === 'function') filterBills();
    });
}
window.saveDriverSalary = saveDriverSalary;

function deleteCurrentDriverSalary() {
    const id = document.getElementById('dsId').value;
    if (!id) return;
    if (confirm('Are you sure you want to delete this driver salary record?')) {
        let salaries = getDriverSalaries();
        salaries = salaries.filter(s => s.id !== id);
        saveDriverSalaries(salaries);

        const deletedSalaries = getStore('sm_deleted_salaries') || [];
        if (!deletedSalaries.includes(String(id))) {
            deletedSalaries.push(String(id));
            setStore('sm_deleted_salaries', deletedSalaries);
        }

        if (typeof isSupabaseConnected !== 'undefined' && isSupabaseConnected) {
            deleteDriverSalaryFromSupabase(id);
        }

        closeDriverSalaryModal();
        showToast('Driver salary record deleted', 'info');
        renderReports();
        renderDashboard();
        if (typeof filterBills === 'function') filterBills();
    }
}
window.deleteCurrentDriverSalary = deleteCurrentDriverSalary;

function deleteDriverSalaryById(salaryId) {
    if (!salaryId) return;
    if (confirm('Are you sure you want to delete this driver salary record?')) {
        let salaries = getDriverSalaries();
        salaries = salaries.filter(s => s.id !== salaryId);
        saveDriverSalaries(salaries);

        const deletedSalaries = getStore('sm_deleted_salaries') || [];
        if (!deletedSalaries.includes(String(salaryId))) {
            deletedSalaries.push(String(salaryId));
            setStore('sm_deleted_salaries', deletedSalaries);
        }

        if (typeof isSupabaseConnected !== 'undefined' && isSupabaseConnected) {
            deleteDriverSalaryFromSupabase(salaryId);
        }

        showToast('Driver salary record deleted', 'info');
        renderReports();
        renderDashboard();
        if (typeof filterBills === 'function') filterBills();
    }
}
window.deleteDriverSalaryById = deleteDriverSalaryById;

function toggleStandaloneSalaryPaidStatus(salaryId, newStatus, event) {
    if (event) event.stopPropagation();
    const salaries = getDriverSalaries();
    const record = salaries.find(s => s.id === salaryId);
    if (!record) return;

    record.status = newStatus;
    record.updatedAt = new Date().toISOString();
    saveDriverSalaries(salaries);

    if (typeof isSupabaseConnected !== 'undefined' && isSupabaseConnected) {
        uploadDriverSalaryToSupabase(record);
    }

    showToast(`Salary for ${record.driverName} marked as ${newStatus.toUpperCase()}! ✅`, 'success');
    renderReports();
}
window.toggleStandaloneSalaryPaidStatus = toggleStandaloneSalaryPaidStatus;

// Backward compatibility helper stubs
function populateDriverQuickChips(selectedDriver) {}
window.populateDriverQuickChips = populateDriverQuickChips;
function selectDriverName(name) { selectPrimaryDriver(name); }
window.selectDriverName = selectDriverName;
function onDriverNameInput(val) {}
window.onDriverNameInput = onDriverNameInput;
function setDriverSalaryAmount(amount) { setDsAmount(amount); }
window.setDriverSalaryAmount = setDriverSalaryAmount;
function setDriverSalaryStatus(status) { setDsStatus(status); }
window.setDriverSalaryStatus = setDriverSalaryStatus;

// ===================================================
// VEHICLE SERVICE EXPENSES STORE & MANAGEMENT
// ===================================================
function openVehicleServiceModal(serviceId, prefillVehicleId) {
    const modal = document.getElementById('vehicleServiceModal');
    if (!modal) return;

    // Ensure vehicle dropdown is populated
    const vSelect = document.getElementById('serviceVehicle');
    if (vSelect && (!vSelect.options || vSelect.options.length <= 1)) {
        const vehicles = getVehicles();
        vSelect.innerHTML = '<option value="">Select Vehicle</option>' + 
            vehicles.map(v => `<option value="${v.id}">${v.name} (${v.number})</option>`).join('');
    }

    if (serviceId) {
        const services = getVehicleServices();
        const item = services.find(s => s.id === serviceId);
        if (item) {
            document.getElementById('vehicleServiceModalTitle').textContent = 'Edit Vehicle Service Expense';
            document.getElementById('serviceId').value = item.id;
            document.getElementById('serviceDate').value = item.date || new Date().toISOString().split('T')[0];
            document.getElementById('serviceVehicle').value = item.vehicleId || '';
            document.getElementById('serviceType').value = item.serviceType || 'General Service';
            document.getElementById('serviceAmount').value = item.amount || '';
            document.getElementById('serviceGarage').value = item.garage || '';
            document.getElementById('serviceOdometer').value = item.odometer || '';
            document.getElementById('serviceNotes').value = item.notes || '';
            const delBtn = document.getElementById('serviceDeleteBtn');
            if (delBtn) delBtn.style.display = 'inline-flex';
            modal.classList.add('show');
            return;
        }
    }

    // New Service entry
    document.getElementById('vehicleServiceModalTitle').textContent = 'Add Vehicle Service Expense';
    document.getElementById('serviceId').value = '';
    document.getElementById('serviceDate').value = new Date().toISOString().split('T')[0];
    if (prefillVehicleId) {
        document.getElementById('serviceVehicle').value = prefillVehicleId;
    } else {
        document.getElementById('serviceVehicle').value = '';
    }
    document.getElementById('serviceType').value = 'General Service';
    document.getElementById('serviceAmount').value = '';
    document.getElementById('serviceGarage').value = '';
    document.getElementById('serviceOdometer').value = '';
    document.getElementById('serviceNotes').value = '';
    const delBtn = document.getElementById('serviceDeleteBtn');
    if (delBtn) delBtn.style.display = 'none';

    modal.classList.add('show');
}
window.openVehicleServiceModal = openVehicleServiceModal;

function closeVehicleServiceModal() {
    const modal = document.getElementById('vehicleServiceModal');
    if (modal) modal.classList.remove('show');
}
window.closeVehicleServiceModal = closeVehicleServiceModal;

function saveVehicleService(event) {
    if (event) event.preventDefault();
    const id = document.getElementById('serviceId').value;
    const date = document.getElementById('serviceDate').value;
    const vehicleId = document.getElementById('serviceVehicle').value;
    const serviceType = document.getElementById('serviceType').value;
    const amount = parseFloat(document.getElementById('serviceAmount').value) || 0;
    const garage = (document.getElementById('serviceGarage').value || '').trim();
    const odometer = document.getElementById('serviceOdometer').value ? parseFloat(document.getElementById('serviceOdometer').value) : null;
    const notes = (document.getElementById('serviceNotes').value || '').trim();

    if (!vehicleId) {
        showToast('Please select a fleet vehicle', 'warning');
        return;
    }
    if (amount <= 0) {
        showToast('Please enter a valid service price / amount', 'warning');
        return;
    }

    const services = getVehicleServices();
    const serviceData = {
        date,
        vehicleId,
        serviceType,
        amount,
        garage,
        odometer,
        notes,
        updatedAt: new Date().toISOString()
    };

    const targetId = id || generateUUID();
    serviceData.id = targetId;

    if (id) {
        const index = services.findIndex(s => s.id === id);
        if (index !== -1) {
            services[index] = { ...services[index], ...serviceData };
        }
        showToast('Service expense record updated! ✅', 'success');
    } else {
        serviceData.createdAt = new Date().toISOString();
        services.push(serviceData);
        const v = getVehicleById(vehicleId);
        addNotification(`Service expense: ${formatCurrency(amount)} for ${v ? getVehicleDisplay(v) : 'vehicle'} (${serviceType})`);
        showToast(`Service expense saved: ${formatCurrency(amount)} for ${v ? v.number : 'vehicle'}! 🛠️`, 'success');
    }

    saveVehicleServices(services);

    if (isSupabaseConnected) {
        uploadVehicleServiceToSupabase(serviceData);
        persistFleetToSupabase();
    }

    const submitBtn = (event && event.target) ? event.target.querySelector('button[type="submit"]') : document.querySelector('#vehicleServiceForm button[type="submit"]');
    animateButtonSuccess(submitBtn, '✓ Saved Successfully!', () => {
        closeVehicleServiceModal();
        renderVehicles();
        renderDashboard();
        renderReports();
    });
}
window.saveVehicleService = saveVehicleService;

function deleteCurrentVehicleService() {
    const id = document.getElementById('serviceId').value;
    if (!id) return;
    if (!confirm('Are you sure you want to delete this vehicle service record?')) return;

    let services = getVehicleServices();
    services = services.filter(s => s.id !== id);
    saveVehicleServices(services);

    if (isSupabaseConnected) {
        deleteVehicleServiceFromSupabase(id);
        persistFleetToSupabase();
    }

    closeVehicleServiceModal();
    renderVehicles();
    renderDashboard();
    renderReports();
    showToast('Vehicle service expense deleted 🗑️', 'info');
}
window.deleteCurrentVehicleService = deleteCurrentVehicleService;

function mapVehicleServiceToSupabase(s) {
    return {
        id: s.id,
        date: s.date,
        vehicle_id: s.vehicleId || null,
        service_type: s.serviceType || 'General Service',
        amount: parseFloat(s.amount) || 0,
        garage: s.garage || null,
        odometer: s.odometer ? parseFloat(s.odometer) : null,
        notes: s.notes || null,
        updated_at: s.updatedAt || new Date().toISOString()
    };
}
window.mapVehicleServiceToSupabase = mapVehicleServiceToSupabase;

function mapVehicleServiceFromSupabase(row) {
    return {
        id: row.id,
        date: row.date,
        vehicleId: row.vehicle_id,
        serviceType: row.service_type || 'General Service',
        amount: parseFloat(row.amount) || 0,
        garage: row.garage || '',
        odometer: row.odometer,
        notes: row.notes || '',
        createdAt: row.created_at,
        updatedAt: row.updated_at
    };
}
window.mapVehicleServiceFromSupabase = mapVehicleServiceFromSupabase;


function updateLocalTripUI(isLocal) {
    const custRow = document.getElementById('billCustomerDetailsRow');
    const notice = document.getElementById('localTripCustomerNotice');
    const custName = document.getElementById('customerName');
    if (isLocal) {
        if (custRow) custRow.style.display = 'none';
        if (notice) notice.style.display = 'flex';
        if (custName) {
            custName.removeAttribute('required');
            if (!custName.value || custName.value === 'Local Trip') custName.value = 'Local Trip';
        }
    } else {
        if (custRow) custRow.style.display = 'flex';
        if (notice) notice.style.display = 'none';
        if (custName) {
            custName.setAttribute('required', 'required');
            if (custName.value === 'Local Trip') custName.value = '';
        }
    }
}
window.updateLocalTripUI = updateLocalTripUI;

// ===== BILL FROM / TO LOCATION HELPERS =====
function onFromLocationChange() {
    const sel = document.getElementById('fromLocation');
    const wrap = document.getElementById('fromLocationCustomWrap');
    const custom = document.getElementById('fromLocationCustom');
    if (!sel || !wrap) return;
    if (sel.value === 'OTHER') {
        wrap.style.display = 'block';
        if (custom) custom.focus();
    } else {
        wrap.style.display = 'none';
    }
}
window.onFromLocationChange = onFromLocationChange;

function onToLocationChange() {
    const sel = document.getElementById('toLocation');
    const wrap = document.getElementById('toLocationCustomWrap');
    const custom = document.getElementById('toLocationCustom');
    if (!sel || !wrap) return;
    if (sel.value === 'OTHER') {
        wrap.style.display = 'block';
        if (custom) custom.focus();
    } else {
        wrap.style.display = 'none';
    }
}
window.onToLocationChange = onToLocationChange;

function getFromLocationValue() {
    const sel = document.getElementById('fromLocation');
    const custom = document.getElementById('fromLocationCustom');
    if (!sel) return 'Kumbakonam';
    if (sel.value === 'OTHER') {
        return (custom ? custom.value.trim() : '') || 'Kumbakonam';
    }
    return sel.value || 'Kumbakonam';
}
window.getFromLocationValue = getFromLocationValue;

function setFromLocationValue(val) {
    const sel = document.getElementById('fromLocation');
    const wrap = document.getElementById('fromLocationCustomWrap');
    const custom = document.getElementById('fromLocationCustom');
    if (!sel) return;
    const targetVal = val ? val.trim() : 'Kumbakonam';
    let found = false;
    for (let i = 0; i < sel.options.length; i++) {
        if (sel.options[i].value.toLowerCase() === targetVal.toLowerCase()) {
            sel.selectedIndex = i;
            found = true;
            break;
        }
    }
    if (found) {
        if (wrap) wrap.style.display = 'none';
    } else {
        sel.value = 'OTHER';
        if (wrap) {
            wrap.style.display = 'block';
            if (custom) custom.value = targetVal;
        }
    }
}
window.setFromLocationValue = setFromLocationValue;

function getToLocationValue() {
    const sel = document.getElementById('toLocation');
    const custom = document.getElementById('toLocationCustom');
    if (!sel) return '';
    if (sel.value === 'OTHER') {
        return (custom ? custom.value.trim() : '');
    }
    return sel.value || '';
}
window.getToLocationValue = getToLocationValue;

function setToLocationValue(val) {
    const sel = document.getElementById('toLocation');
    const wrap = document.getElementById('toLocationCustomWrap');
    const custom = document.getElementById('toLocationCustom');
    if (!sel) return;
    if (!val) {
        sel.value = 'Kumbakonam';
        if (wrap) wrap.style.display = 'none';
        return;
    }
    const targetVal = val.trim();
    let found = false;
    for (let i = 0; i < sel.options.length; i++) {
        if (sel.options[i].value.toLowerCase() === targetVal.toLowerCase()) {
            sel.selectedIndex = i;
            found = true;
            break;
        }
    }
    if (found) {
        if (wrap) wrap.style.display = 'none';
    } else {
        sel.value = 'OTHER';
        if (wrap) {
            wrap.style.display = 'block';
            if (custom) custom.value = targetVal;
        }
    }
}
window.setToLocationValue = setToLocationValue;


// ===== BILLING =====
// Charge Description Presets (Local Delivery first)
const CHARGE_DESCRIPTION_OPTIONS = [
    { value: 'Local Delivery', label: 'Local Delivery' },
    { value: 'Transport Charge', label: 'Transport Charge' },
    { value: 'Loading & Unloading Charge', label: 'Loading & Unloading Charge' },
    { value: 'Halting / Detention Charge', label: 'Halting / Detention Charge' },
    { value: 'Toll & Fastag Charge', label: 'Toll & Fastag Charge' },
    { value: 'Driver Batta / Allowance', label: 'Driver Batta / Allowance' },
    { value: 'Fuel Surcharge', label: 'Fuel Surcharge' },
    { value: 'OTHER', label: '✏️ Other / Custom Description...' }
];

function renderLineItemRow(index = 0, defaultDesc = 'Local Delivery', defaultAmount = '') {
    const isStandard = CHARGE_DESCRIPTION_OPTIONS.some(o => o.value === defaultDesc && o.value !== 'OTHER');
    const selected = isStandard ? defaultDesc : (defaultDesc ? 'OTHER' : 'Local Delivery');
    const customVal = isStandard ? '' : (defaultDesc || '');
    const isCustom = selected === 'OTHER';

    const optsHtml = CHARGE_DESCRIPTION_OPTIONS.map(o => 
        `<option value="${o.value}" ${o.value === selected ? 'selected' : ''}>${o.label}</option>`
    ).join('');

    const safeDesc = (defaultDesc || 'Local Delivery').replace(/"/g, '&quot;');
    const safeCustom = customVal.replace(/"/g, '&quot;');
    const amountVal = (defaultAmount !== '' && defaultAmount !== null && defaultAmount !== undefined) ? defaultAmount : '';

    return `
        <div class="line-item" data-index="${index}">
            <div class="item-desc-wrap">
                <select class="item-desc-select" onchange="handleChargeSelectChange(this)" aria-label="Charge Description">
                    ${optsHtml}
                </select>
                <input 
                    type="text" 
                    placeholder="Type custom charge description..." 
                    class="item-desc-custom" 
                    value="${safeCustom}" 
                    style="${isCustom ? 'display:block;' : 'display:none;'}"
                    oninput="handleChargeCustomInput(this)"
                >
                <input type="hidden" class="item-desc" value="${safeDesc}">
            </div>
            <input type="number" placeholder="Amount (₹)" class="item-amount" min="0" step="0.01" value="${amountVal}" required oninput="calculateBillTotal()">
            <button type="button" class="line-item-remove" onclick="removeLineItem(this)" title="Remove Charge">✕</button>
        </div>`;
}

function handleChargeSelectChange(selectEl) {
    const wrap = selectEl.closest('.item-desc-wrap');
    if (!wrap) return;
    const customInput = wrap.querySelector('.item-desc-custom');
    const hiddenInput = wrap.querySelector('.item-desc');
    const val = selectEl.value;

    if (val === 'OTHER') {
        if (customInput) {
            customInput.style.display = 'block';
            customInput.focus();
            if (hiddenInput) hiddenInput.value = customInput.value.trim() || 'Custom Charge';
        }
    } else {
        if (customInput) customInput.style.display = 'none';
        if (hiddenInput) hiddenInput.value = val;
    }
}
window.handleChargeSelectChange = handleChargeSelectChange;

function handleChargeCustomInput(inputEl) {
    const wrap = inputEl.closest('.item-desc-wrap');
    if (!wrap) return;
    const hiddenInput = wrap.querySelector('.item-desc');
    if (hiddenInput) {
        hiddenInput.value = inputEl.value.trim() || 'Custom Charge';
    }
}
window.handleChargeCustomInput = handleChargeCustomInput;

function applyQuickChargePreset(presetName) {
    const container = document.getElementById('lineItems');
    if (!container) return;
    const rows = container.querySelectorAll('.line-item');
    const lastRow = rows.length > 0 ? rows[rows.length - 1] : null;
    const lastAmount = lastRow ? lastRow.querySelector('.item-amount')?.value : '';

    if (lastRow && (!lastAmount || parseFloat(lastAmount) === 0)) {
        const select = lastRow.querySelector('.item-desc-select');
        const hidden = lastRow.querySelector('.item-desc');
        const custom = lastRow.querySelector('.item-desc-custom');
        if (select) {
            select.value = presetName;
            if (custom) custom.style.display = 'none';
            if (hidden) hidden.value = presetName;
        }
        lastRow.querySelector('.item-amount')?.focus();
    } else {
        addLineItem(presetName);
    }
    showToast(`Charge set: ${presetName} 🚚`, 'info');
}
window.applyQuickChargePreset = applyQuickChargePreset;

let activeConvertingBookingId = null;

function openBillModal(billId) {
    activeConvertingBookingId = null;
    const modal = document.getElementById('billModal');
    const form = document.getElementById('billForm');
    form.reset();

    // Reset line items with Local Delivery as first default
    document.getElementById('lineItems').innerHTML = renderLineItemRow(0, 'Local Delivery', '');

    if (billId) {
        // Edit mode
        const bill = getBills().find(b => b.id === billId);
        if (!bill) return;
        document.getElementById('billModalTitle').textContent = 'Edit Bill';
        document.getElementById('billId').value = bill.id;
        document.getElementById('billNumber').value = bill.billNumber;
        document.getElementById('billDate').value = bill.date;
        document.getElementById('billVehicle').value = bill.vehicleId;
        document.getElementById('customerName').value = bill.customerName;
        document.getElementById('customerPhone').value = bill.customerPhone || '';
        setFromLocationValue(bill.fromLocation || 'Kumbakonam');
        setToLocationValue(bill.toLocation || 'Kumbakonam');
        document.getElementById('goodsDesc').value = bill.goodsDesc || '';

        // Local Income Trip option
        const isLocal = Boolean(bill.isLocalIncome || bill.tripType === 'local');
        const localCheck = document.getElementById('isLocalIncome');
        if (localCheck) localCheck.checked = isLocal;
        updateLocalTripUI(isLocal);

        document.getElementById('gstPercent').value = bill.gstPercent || 0;
        document.getElementById('amountPaid').value = bill.amountPaid || 0;
        document.getElementById('paymentStatus').value = bill.paymentStatus;
        document.getElementById('billNotes').value = bill.notes || '';

        // Restore line items
        const lineItemsContainer = document.getElementById('lineItems');
        lineItemsContainer.innerHTML = '';
        if (bill.lineItems && bill.lineItems.length > 0) {
            bill.lineItems.forEach((item, i) => {
                lineItemsContainer.insertAdjacentHTML('beforeend', renderLineItemRow(i, item.desc || 'Local Delivery', item.amount || 0));
            });
        } else {
            lineItemsContainer.innerHTML = renderLineItemRow(0, 'Local Delivery', '');
        }

        calculateBillTotal();
        calculateBillBalance();
    } else {
        // New bill
        document.getElementById('billModalTitle').textContent = 'Create New Bill';
        document.getElementById('billId').value = '';
        recalibrateBillCounter();
        const autoNext = getNextBillNumber();
        document.getElementById('billNumber').value = autoNext;
        document.getElementById('billDate').value = new Date().toISOString().split('T')[0];
        setFromLocationValue('Kumbakonam');
        setToLocationValue('Kumbakonam');
        const localCheck = document.getElementById('isLocalIncome');
        if (localCheck) localCheck.checked = false;
        updateLocalTripUI(false);

        document.getElementById('billSubtotal').textContent = '₹0.00';
        document.getElementById('billGst').textContent = '₹0.00';
        document.getElementById('billGrandTotal').textContent = '₹0.00';
        document.getElementById('billBalance').value = '₹0.00';
    }

    const delBtn = document.getElementById('billModalDeleteBtn');
    if (delBtn) delBtn.style.display = billId ? 'inline-flex' : 'none';

    modal.classList.add('show');
}

let driverSalaryManuallyEdited = false;
function onDriverSalaryAmountInput() {
    driverSalaryManuallyEdited = true;
}
window.onDriverSalaryAmountInput = onDriverSalaryAmountInput;

function onLocalIncomeTripToggle() {
    const isLocal = document.getElementById('isLocalIncome').checked;
    updateLocalTripUI(isLocal);
    if (isLocal) {
        showToast('⚡ Local Trip enabled: Customer details hidden & omitted', 'info');
    } else {
        showToast('Standard Trip: Customer details restored', 'info');
    }
}
window.onLocalIncomeTripToggle = onLocalIncomeTripToggle;

function toggleDriverSalaryFields() {
    const isChecked = document.getElementById('addToDriverSalary').checked;
    const salaryDrawer = document.getElementById('driverSalaryDetails');
    if (salaryDrawer) {
        salaryDrawer.style.display = isChecked ? 'block' : 'none';
    }
    if (isChecked) {
        const driverInput = document.getElementById('driverName');
        if (driverInput && !driverInput.value) {
            const vId = document.getElementById('billVehicle').value;
            if (vId) {
                const recent = getFuelLogs().filter(f => f.vehicleId === vId && f.driver).sort((a,b) => new Date(b.date) - new Date(a.date));
                if (recent.length > 0) driverInput.value = recent[0].driver;
            }
        }
        populateDriverQuickChips(driverInput ? driverInput.value : '');
        const salaryInput = document.getElementById('driverSalaryAmount');
        if (salaryInput && (!salaryInput.value || parseFloat(salaryInput.value) === 0)) {
            syncDriverSalaryWithTotal();
        }
    }
}
window.toggleDriverSalaryFields = toggleDriverSalaryFields;

function syncDriverSalaryWithTotal() {
    const amounts = document.querySelectorAll('#lineItems .item-amount');
    let subtotal = 0;
    amounts.forEach(input => { subtotal += parseFloat(input.value) || 0; });
    const gstPercent = parseFloat(document.getElementById('gstPercent').value) || 0;
    const grandTotal = subtotal + (subtotal * gstPercent / 100);
    const salaryInput = document.getElementById('driverSalaryAmount');
    if (salaryInput) {
        salaryInput.value = grandTotal > 0 ? grandTotal.toFixed(2) : '0.00';
        driverSalaryManuallyEdited = false;
        showToast('Salary set to bill total: ' + formatCurrency(grandTotal), 'info');
    }
}
window.syncDriverSalaryWithTotal = syncDriverSalaryWithTotal;

function deleteCurrentModalBill() {
    const id = document.getElementById('billId').value;
    if (!id) return;
    deleteBill(id);
    closeBillModal();
}
window.deleteCurrentModalBill = deleteCurrentModalBill;

function closeBillModal() {
    activeConvertingBookingId = null;
    document.getElementById('billModal').classList.remove('show');
}

function addLineItem(defaultDesc = 'Local Delivery') {
    const container = document.getElementById('lineItems');
    const index = container.children.length;
    container.insertAdjacentHTML('beforeend', renderLineItemRow(index, defaultDesc, ''));
    const newRow = container.lastElementChild;
    const amtInput = newRow?.querySelector('.item-amount');
    if (amtInput) amtInput.focus();
}
window.addLineItem = addLineItem;

function removeLineItem(btn) {
    const container = document.getElementById('lineItems');
    if (container.children.length <= 1) {
        showToast('At least one charge item is required', 'error');
        return;
    }
    btn.closest('.line-item').remove();
    calculateBillTotal();
}

function calculateBillTotal() {
    const amounts = document.querySelectorAll('#lineItems .item-amount');
    let subtotal = 0;
    amounts.forEach(input => {
        subtotal += parseFloat(input.value) || 0;
    });

    const gstPercent = parseFloat(document.getElementById('gstPercent').value) || 0;
    const gst = subtotal * (gstPercent / 100);
    const grandTotal = subtotal + gst;

    document.getElementById('billSubtotal').textContent = formatCurrency(subtotal);
    document.getElementById('billGst').textContent = formatCurrency(gst);
    document.getElementById('billGrandTotal').textContent = formatCurrency(grandTotal);

    // Keep Driver Salary synced if enabled and not manually overridden
    const addSalary = document.getElementById('addToDriverSalary');
    const salaryInput = document.getElementById('driverSalaryAmount');
    if (addSalary && addSalary.checked && salaryInput && !driverSalaryManuallyEdited) {
        salaryInput.value = grandTotal > 0 ? grandTotal.toFixed(2) : '';
    }

    calculateBillBalance();
}

function calculateBillBalance() {
    const amounts = document.querySelectorAll('#lineItems .item-amount');
    let subtotal = 0;
    amounts.forEach(input => {
        subtotal += parseFloat(input.value) || 0;
    });
    const gstPercent = parseFloat(document.getElementById('gstPercent').value) || 0;
    const grandTotal = subtotal + (subtotal * gstPercent / 100);
    const paid = parseFloat(document.getElementById('amountPaid').value) || 0;
    const balance = grandTotal - paid;
    document.getElementById('billBalance').value = formatCurrency(balance);

    // Auto set payment status
    if (paid === 0) {
        document.getElementById('paymentStatus').value = 'unpaid';
    } else if (paid >= grandTotal) {
        document.getElementById('paymentStatus').value = 'paid';
    } else {
        document.getElementById('paymentStatus').value = 'partial';
    }
}

function saveBill(event) {
    event.preventDefault();
    const bills = getBills();
    const id = document.getElementById('billId').value;

    // Collect line items
    const lineItems = [];
    document.querySelectorAll('#lineItems .line-item').forEach(li => {
        const hidden = li.querySelector('.item-desc');
        const select = li.querySelector('.item-desc-select');
        const custom = li.querySelector('.item-desc-custom');
        let desc = '';
        if (hidden && hidden.value) {
            desc = hidden.value.trim();
        } else if (select && select.value) {
            desc = select.value === 'OTHER' ? (custom?.value.trim() || 'Custom Charge') : select.value;
        }
        if (!desc) desc = 'Local Delivery';

        lineItems.push({
            desc: desc,
            amount: parseFloat(li.querySelector('.item-amount')?.value) || 0
        });
    });

    const subtotal = lineItems.reduce((s, i) => s + i.amount, 0);
    const gstPercent = parseFloat(document.getElementById('gstPercent').value) || 0;
    const gst = subtotal * (gstPercent / 100);
    const grandTotal = subtotal + gst;
    const amountPaid = parseFloat(document.getElementById('amountPaid').value) || 0;

    const isLocalIncome = document.getElementById('isLocalIncome') ? document.getElementById('isLocalIncome').checked : false;
    const addToDriverSalary = document.getElementById('addToDriverSalary') ? document.getElementById('addToDriverSalary').checked : false;
    const driverName = document.getElementById('driverName') ? document.getElementById('driverName').value.trim() : '';
    const driverSalaryAmount = addToDriverSalary ? (parseFloat(document.getElementById('driverSalaryAmount')?.value) || 0) : 0;
    const driverSalaryStatus = document.getElementById('driverSalaryStatus') ? document.getElementById('driverSalaryStatus').value : 'paid';

    let customerName = document.getElementById('customerName').value.trim();
    let customerPhone = document.getElementById('customerPhone').value.trim();
    if (isLocalIncome) {
        if (!customerName || customerName === 'Local Trip') customerName = 'Local Trip';
        customerPhone = '';
    }

    const billData = {
        billNumber: document.getElementById('billNumber').value,
        date: document.getElementById('billDate').value,
        vehicleId: document.getElementById('billVehicle').value,
        customerName: customerName,
        customerPhone: customerPhone,
        fromLocation: getFromLocationValue(),
        toLocation: getToLocationValue(),
        goodsDesc: document.getElementById('goodsDesc').value,
        isLocalIncome: isLocalIncome,
        addToDriverSalary: addToDriverSalary,
        driverName: driverName,
        driverSalaryAmount: driverSalaryAmount,
        driverSalaryStatus: driverSalaryStatus,
        lineItems,
        subtotal,
        gstPercent,
        gst,
        grandTotal,
        amountPaid,
        balance: grandTotal - amountPaid,
        paymentStatus: document.getElementById('paymentStatus').value,
        notes: document.getElementById('billNotes').value,
        updatedAt: new Date().toISOString()
    };

    const targetBillId = id || generateUUID();
    billData.id = targetBillId;

    if (id) {
        // Update existing bill (preserve its billNumber)
        const index = bills.findIndex(b => b.id === id);
        if (index !== -1) {
            billData.createdAt = bills[index].createdAt || billData.updatedAt;
            bills[index] = { ...bills[index], ...billData };
        }
        showToast('Bill updated successfully! ✅', 'success');
    } else {
        // New bill booking: ensure unique sequential bill number
        let assignedNumber = (document.getElementById('billNumber').value || '').trim();
        const existingBills = getBills();
        const isDuplicate = assignedNumber && existingBills.some(b => b.billNumber && b.billNumber.trim().toLowerCase() === assignedNumber.toLowerCase());

        if (!assignedNumber || isDuplicate) {
            recalibrateBillCounter();
            assignedNumber = getNextBillNumber();
            if (isDuplicate) {
                showToast(`Bill # was duplicate. Auto-changed to ${assignedNumber} ⚡`, 'info');
            }
        }
        billData.billNumber = assignedNumber;
        commitBillNumber(assignedNumber);

        billData.createdAt = new Date().toISOString();
        bills.unshift(billData);
        addNotification(`New bill ${billData.billNumber} created for ${billData.customerName}`);
        showToast(`Bill ${billData.billNumber} created successfully! 🎉`, 'success');
    }

    const convertedBookingId = (!id && activeConvertingBookingId) ? activeConvertingBookingId : null;
    activeConvertingBookingId = null;

    bills.sort(compareBillsNewestFirst);
    saveBills(bills);

    if (convertedBookingId && typeof updateBookingStatus === 'function') {
        updateBookingStatus(convertedBookingId, 'completed');
    }

    if (typeof filterBills === 'function') {
        filterBills();
    } else if (typeof renderBills === 'function') {
        renderBills();
    }
    if (currentPage === 'billing') {
        window.scrollTo(0, 0);
    }

    if (isSupabaseConnected) {
        uploadBillToSupabase(billData);
        persistFleetToSupabase();
    }
    const submitBtn = (event && event.target) ? event.target.querySelector('button[type="submit"]') : document.querySelector('#billForm button[type="submit"]');
    animateButtonSuccess(submitBtn, '✓ Saved Successfully!', () => {
        closeBillModal();
        markOffscreenPagesDirty(currentPage);
        dirtyPages.delete(currentPage);
        if (currentPage === 'billing') {
            filterBills();
            window.scrollTo(0, 0);
        } else if (currentPage === 'dashboard') {
            renderDashboard();
        } else if (currentPage === 'vehicles') {
            renderVehicles();
        } else if (currentPage === 'reports') {
            renderReports();
        } else if (currentPage === 'bookings') {
            if (typeof renderWebsiteBookings === 'function') renderWebsiteBookings();
        }
    });
}

function parseBillNumberNumeric(billNum) {
    const m = String(billNum || '').match(/(\d+)/);
    return m ? (parseInt(m[1], 10) || 0) : 0;
}

function compareBillsNewestFirst(a, b) {
    const bDate = new Date((b && b.date) || 0).getTime() || 0;
    const aDate = new Date((a && a.date) || 0).getTime() || 0;
    if (bDate !== aDate) return bDate - aDate;

    const bCreated = Date.parse((b && b.createdAt) || '') || 0;
    const aCreated = Date.parse((a && a.createdAt) || '') || 0;
    if (bCreated !== aCreated) return bCreated - aCreated;

    const numDiff = parseBillNumberNumeric(b && b.billNumber) - parseBillNumberNumeric(a && a.billNumber);
    if (numDiff !== 0) return numDiff;

    const bUpdated = Date.parse((b && b.updatedAt) || '') || 0;
    const aUpdated = Date.parse((a && a.updatedAt) || '') || 0;
    return bUpdated - aUpdated;
}

function renderBillCardHtml(bill) {
    const v = getVehicleById(bill.vehicleId);
    const isLocal = Boolean(bill.isLocalIncome || bill.tripType === 'local');
    const hasSalary = Boolean(bill.addToDriverSalary);
    const salaryAmt = parseFloat(bill.driverSalaryAmount) || parseFloat(bill.grandTotal) || 0;
    const salaryStatus = bill.driverSalaryStatus || 'paid';

    return `
    <div class="bill-item" onclick="viewBill('${bill.id}')">
        <div class="bill-item-top">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="bill-item-number">${bill.billNumber}</span>
                ${isLocal ? `<span class="badge-tag-local" title="Local Income Trip">⚡ Local Trip</span>` : ''}
                ${hasSalary ? `<span class="badge-tag-salary" title="Driver Salary Allocated">👤 Salary: ${formatCurrency(salaryAmt)}${bill.driverName ? ' (' + bill.driverName + ')' : ''} <span class="${salaryStatus === 'unpaid' ? 'badge-salary-unpaid' : 'badge-salary-paid'}" style="margin-left:2px;font-size:9px;padding:1px 5px;">${salaryStatus.toUpperCase()}</span></span>` : ''}
            </div>
            <span class="bill-item-status ${bill.paymentStatus}">${bill.paymentStatus}</span>
        </div>
        <div class="bill-item-middle">
            <span class="bill-item-customer">${isLocal ? '<span style="color:var(--orange,#EF5226);font-weight:700;">⚡ Local Income Trip</span>' : bill.customerName}</span>
            <span class="bill-item-route">${bill.fromLocation} → ${bill.toLocation}</span>
        </div>
        <div class="bill-item-bottom">
            <span class="bill-item-meta">
                <span>${v ? getVehicleDisplay(v) : '-'}</span>
                <span>${formatDate(bill.date)}</span>
            </span>
            <span class="bill-item-amount">${formatCurrency(bill.grandTotal)}</span>
        </div>
        <div class="bill-item-actions" onclick="event.stopPropagation()">
            <button class="bill-action-btn" onclick="openBillModal('${bill.id}')">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                Edit
            </button>
            <button class="bill-action-btn" onclick="printBill('${bill.id}')">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
                Print
            </button>
            <button class="bill-action-btn" onclick="shareBillWhatsApp('${bill.id}')">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
                Share
            </button>
            <button class="bill-action-btn delete" onclick="event.stopPropagation(); deleteBill('${bill.id}');">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                Delete
            </button>
        </div>
    </div>`;
}

function renderBills() {
    const bills = getBills();
    const container = document.getElementById('billsList');
    if (!container) return;

    if (bills.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                <h3>No Bills Yet</h3>
                <p>Create your first transport bill</p>
            </div>`;
        return;
    }

    // Sort newest first (date -> creation time -> bill number -> updated time)
    const sortedBills = [...bills].sort(compareBillsNewestFirst);
    container.innerHTML = sortedBills.map(renderBillCardHtml).join('');
}

function renderDriverSalaryCardHtml(rawSalary) {
    const s = enrichSalaryWithPhoneMeta(rawSalary);
    const v = getVehicleById(s.vehicleId);
    const isPaid = (s.status || 'paid') !== 'unpaid';

    return `
    <div class="bill-item salary-entry-card" onclick="openDriverSalaryModal('${s.id}')">
        <div class="bill-item-top">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="badge-tag-salary" style="font-size:11px;padding:3px 9px;">👤 Driver Salary</span>
                <span class="${isPaid ? 'badge-salary-paid' : 'badge-salary-unpaid'}">${isPaid ? '✓ PAID' : '⏳ UNPAID'}</span>
                ${s.whatsappSent ? '<span class="badge-wa-sent" title="WhatsApp salary notification sent">💬 WA Sent</span>' : ''}
            </div>
            <span class="bill-item-amount" style="color:#0ea5e9;">${formatCurrency(s.amount)}</span>
        </div>
        <div class="bill-item-middle">
            <span class="bill-item-customer" style="color:#000000;font-weight:700;">👤 ${escapeWaHtml(s.driverName)}</span>
            <span class="bill-item-route">${s.driverPhone ? `<span class="salary-phone-chip">📞 ${escapeWaHtml(s.driverPhone)}</span> ` : ''}${escapeWaHtml(s.notes || 'Driver salary payout')}</span>
        </div>
        <div class="bill-item-bottom">
            <span class="bill-item-meta">
                <span>${v ? getVehicleDisplay(v) : 'General Fleet'}</span>
                <span>${formatDate(s.date)}</span>
            </span>
        </div>
        <div class="bill-item-actions" onclick="event.stopPropagation()">
            <button class="bill-action-btn wa-btn" onclick="event.stopPropagation(); sendSalaryWhatsAppById('${s.id}');" title="${s.driverPhone ? 'Send WhatsApp salary alert to ' + escapeWaHtml(s.driverPhone) : 'Add phone number & send WhatsApp'}">💬 ${s.whatsappSent ? 'Resend WA' : 'WhatsApp'}</button>
            <button class="bill-action-btn" onclick="openDriverSalaryModal('${s.id}')">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                Edit
            </button>
            <button class="bill-action-btn delete" onclick="event.stopPropagation(); deleteDriverSalaryById('${s.id}');">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                Delete
            </button>
        </div>
    </div>`;
}

function filterBills() {
    const search = (document.getElementById('billSearch').value || '').toLowerCase();
    const vehicleFilter = document.getElementById('billVehicleFilter').value;
    const typeFilter = document.getElementById('billTypeFilter') ? document.getElementById('billTypeFilter').value : 'all';
    const statusFilter = document.getElementById('billStatusFilter').value;

    let bills = getBills();
    let standaloneSalaries = [];

    // Include standalone driver salaries when salary filter is active or showing all
    if (typeFilter === 'salary' || typeFilter === 'salary_unpaid' || typeFilter === 'salary_paid' || typeFilter === 'all') {
        standaloneSalaries = getDriverSalaries();
    }

    if (search) {
        bills = bills.filter(b =>
            (b.billNumber && b.billNumber.toLowerCase().includes(search)) ||
            (b.customerName && b.customerName.toLowerCase().includes(search)) ||
            (b.fromLocation && b.fromLocation.toLowerCase().includes(search)) ||
            (b.toLocation && b.toLocation.toLowerCase().includes(search)) ||
            (b.driverName && b.driverName.toLowerCase().includes(search))
        );
        standaloneSalaries = standaloneSalaries.filter(s =>
            (s.driverName && s.driverName.toLowerCase().includes(search)) ||
            (s.notes && s.notes.toLowerCase().includes(search))
        );
    }

    if (vehicleFilter) {
        bills = bills.filter(b => b.vehicleId === vehicleFilter);
        standaloneSalaries = standaloneSalaries.filter(s => s.vehicleId === vehicleFilter);
    }

    if (typeFilter === 'local') {
        bills = bills.filter(b => b.isLocalIncome === true || b.tripType === 'local');
        standaloneSalaries = []; // No standalone salaries for local filter
    } else if (typeFilter === 'standard') {
        bills = bills.filter(b => !b.isLocalIncome && b.tripType !== 'local');
        standaloneSalaries = []; // No standalone salaries for standard filter
    } else if (typeFilter === 'salary') {
        bills = bills.filter(b => b.addToDriverSalary === true);
        // Keep all standalone salaries
    } else if (typeFilter === 'salary_unpaid') {
        bills = bills.filter(b => b.addToDriverSalary === true && b.driverSalaryStatus === 'unpaid');
        standaloneSalaries = standaloneSalaries.filter(s => s.status === 'unpaid');
    } else if (typeFilter === 'salary_paid') {
        bills = bills.filter(b => b.addToDriverSalary === true && b.driverSalaryStatus !== 'unpaid');
        standaloneSalaries = standaloneSalaries.filter(s => (s.status || 'paid') !== 'unpaid');
    } else {
        // typeFilter === 'all' — don't include standalone salaries in the "all" view to avoid cluttering
        standaloneSalaries = [];
    }

    if (statusFilter) {
        bills = bills.filter(b => b.paymentStatus === statusFilter);
        // For standalone salaries, map paid/unpaid to status filter
        if (statusFilter === 'paid') {
            standaloneSalaries = standaloneSalaries.filter(s => (s.status || 'paid') !== 'unpaid');
        } else if (statusFilter === 'unpaid') {
            standaloneSalaries = standaloneSalaries.filter(s => s.status === 'unpaid');
        } else {
            standaloneSalaries = [];
        }
    }

    const container = document.getElementById('billsList');

    if (bills.length === 0 && standaloneSalaries.length === 0) {
        container.innerHTML = '<div class="empty-state"><p>No matching bills found</p></div>';
        return;
    }

    // Create combined sorted items (newest first)
    const billItems = bills.map(b => ({ type: 'bill', date: b.date, data: b }));
    const salaryItems = standaloneSalaries.map(s => ({ type: 'salary', date: s.date, data: s }));
    const combined = [...billItems, ...salaryItems].sort((a, b) => {
        if (a.type === 'bill' && b.type === 'bill') {
            return compareBillsNewestFirst(a.data, b.data);
        }
        const dateDiff = (new Date(b.date || 0).getTime() || 0) - (new Date(a.date || 0).getTime() || 0);
        if (dateDiff !== 0) return dateDiff;
        const bCreated = Date.parse(b.data?.createdAt || b.data?.updatedAt || '') || 0;
        const aCreated = Date.parse(a.data?.createdAt || a.data?.updatedAt || '') || 0;
        return bCreated - aCreated;
    });

    container.innerHTML = combined.map(item => {
        if (item.type === 'salary') {
            return renderDriverSalaryCardHtml(item.data);
        }
        return renderBillCardHtml(item.data);
    }).join('');
}

function viewBill(billId) {
    const bill = getBills().find(b => b.id === billId);
    if (!bill) return;
    const v = getVehicleById(bill.vehicleId);
    const modal = document.getElementById('billViewModal');
    const content = document.getElementById('billViewContent');

    content.innerHTML = `
    <div class="bill-view" id="billPrintArea-${billId}">
        <div class="bill-view-header">
            <img src="logo.png?v=62" alt="Logo">
            <h2>Sri <span>Moorthy</span> Transport</h2>
            <p>PACKERS & MOVERS | 85/A Seenivasa Nagar, Sakkotai, Kumbakonam - 612401</p>
            <p>Phone: 8940481999, 9789401999 | Email: srimoorthypackersandmovers@gmail.com</p>
        </div>

        <div style="display:flex;justify-content:space-between;margin-bottom:16px;">
            <div>
                <strong style="color:var(--orange);">${bill.billNumber}</strong>
            </div>
            <div style="text-align:right;">
                <strong>${formatDate(bill.date)}</strong>
            </div>
        </div>

        <div class="bill-view-section">
            ${(bill.isLocalIncome || bill.tripType === 'local') ? `
                <div class="bill-view-row"><span class="label">Trip Classification</span><span class="value" style="color:var(--orange);font-weight:700;">⚡ Local Income Trip</span></div>
            ` : `
                <div class="bill-view-row"><span class="label">Customer</span><span class="value">${bill.customerName}</span></div>
                ${bill.customerPhone ? `<div class="bill-view-row"><span class="label">Phone</span><span class="value">${bill.customerPhone}</span></div>` : ''}
            `}
            <div class="bill-view-row"><span class="label">From</span><span class="value">${bill.fromLocation}</span></div>
            <div class="bill-view-row"><span class="label">To</span><span class="value">${bill.toLocation}</span></div>
            <div class="bill-view-row"><span class="label">Vehicle</span><span class="value">${v ? getVehicleDisplay(v) : '-'}</span></div>
            ${bill.goodsDesc ? `<div class="bill-view-row"><span class="label">Goods</span><span class="value">${bill.goodsDesc}</span></div>` : ''}
            ${bill.addToDriverSalary ? `<div class="bill-view-row"><span class="label">Driver Salary</span><span class="value" style="color:#0ea5e9;font-weight:700;">${formatCurrency(bill.driverSalaryAmount || bill.grandTotal)} ${bill.driverName ? `(Driver: ${bill.driverName})` : ''} <span class="${(bill.driverSalaryStatus || 'paid') === 'unpaid' ? 'badge-salary-unpaid' : 'badge-salary-paid'}" style="margin-left:4px;font-size:10px;">${(bill.driverSalaryStatus || 'paid').toUpperCase()}</span></span></div>` : ''}
        </div>

        <div class="bill-view-items">
            <table>
                <thead>
                    <tr><th>#</th><th>Description</th><th style="text-align:right;">Amount</th></tr>
                </thead>
                <tbody>
                    ${(bill.lineItems || []).map((item, i) => `
                        <tr><td>${i + 1}</td><td>${item.desc}</td><td style="text-align:right;">${formatCurrency(item.amount)}</td></tr>
                    `).join('')}
                </tbody>
            </table>
        </div>

        <div class="bill-view-totals">
            <div class="bill-view-total-row"><span>Subtotal</span><span>${formatCurrency(bill.subtotal)}</span></div>
            ${bill.gstPercent > 0 ? `<div class="bill-view-total-row"><span>GST (${bill.gstPercent}%)</span><span>${formatCurrency(bill.gst)}</span></div>` : ''}
            <div class="bill-view-total-row grand"><span>Grand Total</span><span>${formatCurrency(bill.grandTotal)}</span></div>
            <div class="bill-view-total-row"><span>Paid</span><span style="color:var(--green);">${formatCurrency(bill.amountPaid)}</span></div>
            <div class="bill-view-total-row"><span>Balance</span><span style="color:${bill.balance > 0 ? 'var(--red)' : 'var(--green)'};">${formatCurrency(bill.balance)}</span></div>
        </div>

        ${bill.notes ? `<div style="margin-top:12px;padding:12px;background:var(--bg-surface);border-radius:var(--radius-sm);font-size:13px;color:var(--text-secondary);">
            <strong>Notes:</strong> ${bill.notes}
        </div>` : ''}

        <div style="text-align:center;margin-top:20px;padding-top:16px;border-top:2px dashed var(--border);font-size:12px;color:var(--text-muted);">
            Thank you for choosing Sri Moorthy Transport!<br>
            www.srimoorthytransport.in
        </div>
    </div>

    <div class="bill-view-actions">
        <button class="btn-secondary-app" onclick="closeBillView()">Close</button>
        <button class="btn-secondary-app" style="color:var(--red);border-color:rgba(239,68,68,0.4);" onclick="deleteBill('${bill.id}'); closeBillView();">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
            Delete
        </button>
        <button class="btn-primary-app" onclick="printBill('${bill.id}')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
            Print
        </button>
        <button class="btn-primary-app" style="background:linear-gradient(135deg, #25D366, #128C7E);" onclick="shareBillWhatsApp('${bill.id}')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z"/></svg>
            WhatsApp
        </button>
    </div>`;

    modal.classList.add('show');
}

function closeBillView() {
    document.getElementById('billViewModal').classList.remove('show');
}

function printBill(billId) {
    const bill = getBills().find(b => b.id === billId);
    if (!bill) return;
    const v = getVehicleById(bill.vehicleId);
    const printLogoUrl = (() => {
        try { return new URL('logo.png?v=62', window.location.href).href; } catch (_) { return 'logo.png?v=62'; }
    })();

    const printWindow = window.open('', '_blank');
    printWindow.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
        <title>Bill ${bill.billNumber} - Sri Moorthy Transport</title>
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Outfit:wght@400;700;800&display=swap" rel="stylesheet">
        <style>
            * { margin: 0; padding: 0; box-sizing: border-box; }
            body { font-family: 'Inter', sans-serif; padding: 24px; color: #333; max-width: 700px; margin: 0 auto; }
            .header { text-align: center; border-bottom: 2px solid #EF5226; padding-bottom: 16px; margin-bottom: 20px; }
            .header img { width: 60px; height: 60px; border-radius: 50%; margin-bottom: 8px; }
            .header h1 { font-family: 'Outfit', sans-serif; font-size: 22px; }
            .header h1 span { color: #EF5226; }
            .header p { font-size: 11px; color: #666; }
            .info-row { display: flex; justify-content: space-between; padding: 6px 0; border-bottom: 1px solid #eee; font-size: 13px; }
            .info-row .label { color: #888; }
            .info-row .value { font-weight: 600; }
            table { width: 100%; border-collapse: collapse; margin: 16px 0; }
            th { text-align: left; font-size: 11px; color: #888; padding: 8px 4px; border-bottom: 2px solid #eee; text-transform: uppercase; }
            td { padding: 8px 4px; border-bottom: 1px solid #eee; font-size: 13px; }
            .totals { background: #f8f9fa; border-radius: 8px; padding: 14px; margin-top: 16px; }
            .total-row { display: flex; justify-content: space-between; padding: 4px 0; font-size: 13px; }
            .grand { border-top: 2px solid #333; padding-top: 8px; margin-top: 6px; font-size: 18px; font-weight: 800; font-family: 'Outfit', sans-serif; }
            .footer { text-align: center; margin-top: 24px; padding-top: 16px; border-top: 2px dashed #ddd; font-size: 12px; color: #888; }
            .bill-number { color: #EF5226; font-weight: 700; font-size: 16px; }
            @media print { body { padding: 0; } }
        </style>
    </head>
    <body>
        <div class="header">
            <img src="${printLogoUrl}" alt="Logo">
            <h1>Sri <span>Moorthy</span> Transport</h1>
            <p>PACKERS & MOVERS</p>
            <p>85/A Seenivasa Nagar, Sakkotai(PO), Kumbakonam - 612401</p>
            <p>Phone: 8940481999, 9789401999 | Email: srimoorthypackersandmovers@gmail.com</p>
        </div>

        <div style="display:flex;justify-content:space-between;margin-bottom:12px;">
            <span class="bill-number">${bill.billNumber}</span>
            <span style="font-weight:600;">${formatDate(bill.date)}</span>
        </div>

        ${(bill.isLocalIncome || bill.tripType === 'local') ? `
            <div class="info-row"><span class="label">Trip Classification</span><span class="value" style="color:#EF5226;font-weight:700;">⚡ Local Income Trip</span></div>
        ` : `
            <div class="info-row"><span class="label">Customer</span><span class="value">${bill.customerName}</span></div>
            ${bill.customerPhone ? `<div class="info-row"><span class="label">Phone</span><span class="value">${bill.customerPhone}</span></div>` : ''}
        `}
        <div class="info-row"><span class="label">From</span><span class="value">${bill.fromLocation}</span></div>
        <div class="info-row"><span class="label">To</span><span class="value">${bill.toLocation}</span></div>
        <div class="info-row"><span class="label">Vehicle</span><span class="value">${v ? getVehicleDisplay(v) : '-'}</span></div>
        ${bill.goodsDesc ? `<div class="info-row"><span class="label">Goods</span><span class="value">${bill.goodsDesc}</span></div>` : ''}
        ${bill.addToDriverSalary ? `<div class="info-row"><span class="label">Driver Salary</span><span class="value" style="color:#0284c7;font-weight:700;">${formatCurrency(bill.driverSalaryAmount || bill.grandTotal)} ${bill.driverName ? `(${bill.driverName})` : ''} [${(bill.driverSalaryStatus || 'paid').toUpperCase()}]</span></div>` : ''}

        <table>
            <thead><tr><th>#</th><th>Description</th><th style="text-align:right;">Amount</th></tr></thead>
            <tbody>
                ${(bill.lineItems || []).map((item, i) => `<tr><td>${i + 1}</td><td>${item.desc}</td><td style="text-align:right;">${formatCurrency(item.amount)}</td></tr>`).join('')}
            </tbody>
        </table>

        <div class="totals">
            <div class="total-row"><span>Subtotal</span><span>${formatCurrency(bill.subtotal)}</span></div>
            ${bill.gstPercent > 0 ? `<div class="total-row"><span>GST (${bill.gstPercent}%)</span><span>${formatCurrency(bill.gst)}</span></div>` : ''}
            <div class="total-row grand"><span>Grand Total</span><span>${formatCurrency(bill.grandTotal)}</span></div>
            <div class="total-row"><span>Amount Paid</span><span>${formatCurrency(bill.amountPaid)}</span></div>
            <div class="total-row"><span>Balance</span><span style="color:${bill.balance > 0 ? '#ef4444' : '#10b981'}">${formatCurrency(bill.balance)}</span></div>
        </div>

        ${bill.notes ? `<div style="margin-top:12px;padding:10px;background:#f8f9fa;border-radius:6px;font-size:12px;color:#666;"><strong>Notes:</strong> ${bill.notes}</div>` : ''}

        <div class="footer">
            Thank you for choosing Sri Moorthy Transport!<br>
            www.srimoorthytransport.in
        </div>

        <script>window.onload = () => window.print();<\/script>
    </body>
    </html>`);
    printWindow.document.close();
}

function shareBillWhatsApp(billId) {
    const bill = getBills().find(b => b.id === billId);
    if (!bill) return;
    const v = getVehicleById(bill.vehicleId);

    let text = `*📋 Sri Moorthy Transport - Bill*\n`;
    text += `━━━━━━━━━━━━━━━━━━\n`;
    text += `*Bill No:* ${bill.billNumber}\n`;
    text += `*Date:* ${formatDate(bill.date)}\n`;
    if (!bill.isLocalIncome && bill.tripType !== 'local') {
        text += `*Customer:* ${bill.customerName}\n`;
    } else {
        text += `*Trip Type:* ⚡ Local Income Trip\n`;
    }
    text += `*From:* ${bill.fromLocation}\n`;
    text += `*To:* ${bill.toLocation}\n`;
    text += `*Vehicle:* ${v ? getVehicleDisplay(v) : '-'}\n`;
    if (bill.addToDriverSalary) text += `*Driver Salary:* ${formatCurrency(bill.driverSalaryAmount || bill.grandTotal)} (${bill.driverName || 'Assigned Driver'}) [${(bill.driverSalaryStatus || 'paid').toUpperCase()}]\n`;
    text += `━━━━━━━━━━━━━━━━━━\n`;
    (bill.lineItems || []).forEach(item => {
        text += `• ${item.desc}: ${formatCurrency(item.amount)}\n`;
    });
    text += `━━━━━━━━━━━━━━━━━━\n`;
    text += `*Grand Total: ${formatCurrency(bill.grandTotal)}*\n`;
    text += `*Paid: ${formatCurrency(bill.amountPaid)}*\n`;
    text += `*Balance: ${formatCurrency(bill.balance)}*\n`;
    text += `━━━━━━━━━━━━━━━━━━\n`;
    text += `Sri Moorthy Transport\n`;
    text += `📞 8940481999 | 🌐 www.srimoorthytransport.in`;

    const phoneNumber = bill.customerPhone ? bill.customerPhone.replace(/\D/g, '') : '';
    const waUrl = phoneNumber
        ? `https://wa.me/91${phoneNumber}?text=${encodeURIComponent(text)}`
        : `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(waUrl, '_blank');
}

function deleteBill(billId, skipConfirm = false) {
    if (!skipConfirm) {
        if (!confirm('Are you sure you want to delete this bill?')) return;
    }
    const cleanId = String(billId).trim();
    let bills = getBills();
    bills = bills.filter(b => String(b.id) !== cleanId && String(b.billNumber) !== cleanId);
    saveBills(bills);

    // Track deleted IDs so cloud sync never resurrects them
    let deletedBills = getStore('sm_deleted_bills') || [];
    if (!deletedBills.includes(cleanId)) {
        deletedBills.push(cleanId);
        setStore('sm_deleted_bills', deletedBills);
    }

    if (isSupabaseConnected) {
        if (hasRelationalTables && isValidUUID(cleanId)) {
            supabaseDeleteById('bills', cleanId).then(({ error }) => {
                if (error) console.error('Failed to delete bill from Supabase:', error);
            });
        }
        persistFleetToSupabase();
    }

    renderBills();
    renderDashboard();
    renderVehicles();
    renderReports();
    showToast('Bill deleted successfully ✅', 'info');
}
window.deleteBill = deleteBill;


// ===== FUEL MANAGEMENT & SMART CALCULATOR =====

const DEFAULT_DIESEL_RATE = 100.22;
const DEFAULT_PETROL_RATE = 102.50;

function getLatestFuelRate(vehicleId = null, fuelType = 'diesel') {
    if (fuelType === 'diesel') {
        const customRate = parseFloat(localStorage.getItem('sm_diesel_rate'));
        return customRate > 0 ? customRate : DEFAULT_DIESEL_RATE;
    }
    const logs = getFuelLogs();
    if (vehicleId) {
        const vehicleLog = logs.find(f => f.vehicleId === vehicleId && (f.fuelType || 'diesel') === fuelType && f.rate > 0);
        if (vehicleLog) return parseFloat(vehicleLog.rate);
    }
    const typeLog = logs.find(f => (f.fuelType || 'diesel') === fuelType && f.rate > 0);
    if (typeLog) return parseFloat(typeLog.rate);
    return fuelType === 'petrol' ? DEFAULT_PETROL_RATE : DEFAULT_DIESEL_RATE;
}

function getPreviousOdometer(vehicleId, currentEntryId = null) {
    if (!vehicleId) return null;
    const logs = getFuelLogs().filter(f => f.vehicleId === vehicleId && f.id !== currentEntryId && f.odometer);
    if (logs.length === 0) return null;
    logs.sort((a, b) => new Date(b.date) - new Date(a.date));
    return parseFloat(logs[0].odometer) || null;
}

function onFuelStationChange() {
    const sel = document.getElementById('fuelStation');
    const wrap = document.getElementById('fuelStationCustomWrap');
    const custom = document.getElementById('fuelStationCustom');
    if (sel && wrap) {
        if (sel.value === 'OTHER') {
            wrap.style.display = 'block';
            if (custom) custom.focus();
        } else {
            wrap.style.display = 'none';
        }
    }
}
window.onFuelStationChange = onFuelStationChange;

function onFuelDriverChange() {
    const sel = document.getElementById('fuelDriver');
    const wrap = document.getElementById('fuelDriverCustomWrap');
    const custom = document.getElementById('fuelDriverCustom');
    if (sel && wrap) {
        if (sel.value === 'OTHER') {
            wrap.style.display = 'block';
            if (custom) custom.focus();
        } else {
            wrap.style.display = 'none';
        }
    }
}
window.onFuelDriverChange = onFuelDriverChange;

function getSelectedFuelStation() {
    const sel = document.getElementById('fuelStation');
    const custom = document.getElementById('fuelStationCustom');
    if (!sel) return 'Kumbakonam (Main)';
    if (sel.value === 'OTHER') {
        return (custom ? custom.value.trim() : '') || 'Kumbakonam (Main)';
    }
    return sel.value || 'Kumbakonam (Main)';
}

function setFuelStationValue(val) {
    const sel = document.getElementById('fuelStation');
    const wrap = document.getElementById('fuelStationCustomWrap');
    const custom = document.getElementById('fuelStationCustom');
    if (!sel) return;
    if (!val) {
        sel.value = 'Kumbakonam (Main)';
        if (wrap) wrap.style.display = 'none';
        return;
    }
    let found = false;
    for (let i = 0; i < sel.options.length; i++) {
        if (sel.options[i].value === val || sel.options[i].value.toLowerCase() === val.toLowerCase()) {
            sel.selectedIndex = i;
            found = true;
            break;
        }
    }
    if (found) {
        if (wrap) wrap.style.display = 'none';
    } else {
        sel.value = 'OTHER';
        if (wrap) {
            wrap.style.display = 'block';
            if (custom) custom.value = val;
        }
    }
}

function getSelectedFuelDriver() {
    const sel = document.getElementById('fuelDriver');
    const custom = document.getElementById('fuelDriverCustom');
    if (!sel) return '';
    if (sel.value === 'OTHER') {
        return (custom ? custom.value.trim() : '');
    }
    return sel.value || '';
}

function setFuelDriverValue(val) {
    const sel = document.getElementById('fuelDriver');
    const wrap = document.getElementById('fuelDriverCustomWrap');
    const custom = document.getElementById('fuelDriverCustom');
    if (!sel) return;
    if (!val) {
        sel.value = '';
        if (wrap) wrap.style.display = 'none';
        return;
    }
    let found = false;
    const cleanVal = val.trim().toUpperCase();
    for (let i = 0; i < sel.options.length; i++) {
        if (sel.options[i].value.toUpperCase() === cleanVal) {
            sel.selectedIndex = i;
            found = true;
            break;
        }
    }
    if (found) {
        if (wrap) wrap.style.display = 'none';
    } else {
        sel.value = 'OTHER';
        if (wrap) {
            wrap.style.display = 'block';
            if (custom) custom.value = val;
        }
    }
}

function openFuelModal(fuelId) {
    const modal = document.getElementById('fuelModal');
    const form = document.getElementById('fuelForm');
    form.reset();

    const rateBadge = document.getElementById('fuelRateBadge');

    if (fuelId) {
        const entry = getFuelLogs().find(f => f.id === fuelId);
        if (!entry) return;
        document.getElementById('fuelModalTitle').textContent = 'Edit Fuel Entry';
        document.getElementById('fuelId').value = entry.id;
        document.getElementById('fuelDate').value = entry.date;
        document.getElementById('fuelVehicle').value = entry.vehicleId;
        setFuelStationValue(entry.station || 'Kumbakonam (Main)');
        document.getElementById('fuelType').value = entry.fuelType || 'diesel';
        document.getElementById('fuelLitres').value = entry.litres;
        document.getElementById('fuelRate').value = entry.rate;
        const totalAmountEl = document.getElementById('fuelTotalAmount');
        if (totalAmountEl) totalAmountEl.value = entry.totalAmount;
        document.getElementById('fuelTotal').value = formatCurrency(entry.totalAmount);
        document.getElementById('fuelOdometer').value = entry.odometer || '';
        setFuelDriverValue(entry.driver || '');
        document.getElementById('fuelNotes').value = entry.notes || '';
        if (rateBadge) rateBadge.textContent = `Recorded: ₹${parseFloat(entry.rate).toFixed(2)}/L`;
    } else {
        document.getElementById('fuelModalTitle').textContent = 'Add Fuel Entry';
        document.getElementById('fuelId').value = '';
        document.getElementById('fuelDate').value = new Date().toISOString().split('T')[0];
        setFuelStationValue('Kumbakonam (Main)');
        setFuelDriverValue('');
        const defaultRate = getLatestFuelRate(null, 'diesel');
        document.getElementById('fuelRate').value = defaultRate.toFixed(2);
        document.getElementById('fuelLitres').value = '';
        const totalAmountEl = document.getElementById('fuelTotalAmount');
        if (totalAmountEl) totalAmountEl.value = '';
        document.getElementById('fuelTotal').value = '₹0.00';
        if (rateBadge) rateBadge.textContent = `Auto-rate: ₹${defaultRate.toFixed(2)}/L`;
    }

    const delBtn = document.getElementById('fuelModalDeleteBtn');
    if (delBtn) delBtn.style.display = fuelId ? 'inline-flex' : 'none';

    updateFuelAnalysis();
    modal.classList.add('show');
}

function deleteCurrentModalFuel() {
    const id = document.getElementById('fuelId').value;
    if (!id) return;
    deleteFuel(id);
    closeFuelModal();
}
window.deleteCurrentModalFuel = deleteCurrentModalFuel;

function closeFuelModal() {
    document.getElementById('fuelModal').classList.remove('show');
}

function onFuelRateInput() {
    const rate = parseFloat(document.getElementById('fuelRate').value) || 0;
    const litres = parseFloat(document.getElementById('fuelLitres').value) || 0;
    const totalInput = document.getElementById('fuelTotalAmount');
    const fuelType = document.getElementById('fuelType')?.value || 'diesel';

    if (rate > 0 && fuelType === 'diesel') {
        localStorage.setItem('sm_diesel_rate', rate.toFixed(2));
    }

    if (rate > 0 && litres > 0) {
        const total = litres * rate;
        if (totalInput) totalInput.value = total.toFixed(2);
        document.getElementById('fuelTotal').value = formatCurrency(total);
    }
    updateFuelAnalysis();
}

function onFuelLitresInput() {
    const litres = parseFloat(document.getElementById('fuelLitres').value) || 0;
    const rate = parseFloat(document.getElementById('fuelRate').value) || 0;
    const totalInput = document.getElementById('fuelTotalAmount');

    if (rate > 0) {
        const total = litres * rate;
        if (totalInput) totalInput.value = total > 0 ? total.toFixed(2) : '';
        document.getElementById('fuelTotal').value = formatCurrency(total);
    }
    updateFuelAnalysis();
}

function onFuelTotalAmountInput() {
    const total = parseFloat(document.getElementById('fuelTotalAmount').value) || 0;
    const rate = parseFloat(document.getElementById('fuelRate').value) || 0;
    const litresInput = document.getElementById('fuelLitres');

    if (rate > 0 && total > 0) {
        const litres = total / rate;
        if (litresInput) litresInput.value = litres.toFixed(2);
    }
    document.getElementById('fuelTotal').value = formatCurrency(total);
    updateFuelAnalysis();
}

function onFuelVehicleChanged() {
    const vehicleId = document.getElementById('fuelVehicle').value;
    const fuelType = document.getElementById('fuelType').value || 'diesel';
    const rateInput = document.getElementById('fuelRate');
    const rateBadge = document.getElementById('fuelRateBadge');

    const suggestedRate = getLatestFuelRate(vehicleId, fuelType);
    if (!rateInput.value || parseFloat(rateInput.value) <= 0) {
        rateInput.value = suggestedRate.toFixed(2);
    }
    if (rateBadge) {
        rateBadge.textContent = `Auto-rate: ₹${suggestedRate.toFixed(2)}/L`;
    }
    updateFuelAnalysis();
}

function onFuelTypeChanged() {
    const vehicleId = document.getElementById('fuelVehicle').value;
    const fuelType = document.getElementById('fuelType').value || 'diesel';
    const suggestedRate = getLatestFuelRate(vehicleId, fuelType);
    document.getElementById('fuelRate').value = suggestedRate.toFixed(2);
    const rateBadge = document.getElementById('fuelRateBadge');
    if (rateBadge) rateBadge.textContent = `Auto-rate: ₹${suggestedRate.toFixed(2)}/L`;
    onFuelRateInput();
}

function applyFuelAmount(amount) {
    const totalInput = document.getElementById('fuelTotalAmount');
    if (totalInput) totalInput.value = amount;
    onFuelTotalAmountInput();
    showToast(`Auto-calculated litres for ₹${amount}`, 'info');
}

function applyFuelLitres(litres) {
    const litresInput = document.getElementById('fuelLitres');
    if (litresInput) litresInput.value = litres;
    onFuelLitresInput();
    showToast(`Auto-calculated price for ${litres} L`, 'info');
}

function updateFuelAnalysis() {
    const litres = parseFloat(document.getElementById('fuelLitres')?.value) || 0;
    const rate = parseFloat(document.getElementById('fuelRate')?.value) || 0;
    const totalAmount = parseFloat(document.getElementById('fuelTotalAmount')?.value) || (litres * rate);
    const vehicleId = document.getElementById('fuelVehicle')?.value;
    const fuelId = document.getElementById('fuelId')?.value;
    const odoInput = document.getElementById('fuelOdometer')?.value;
    const currentOdo = odoInput ? parseFloat(odoInput) : null;

    // UI elements
    const analysisLitres = document.getElementById('analysisLitres');
    const analysisCost = document.getElementById('analysisCost');
    const analysisRateTrend = document.getElementById('analysisRateTrend');
    const analysisTripDistance = document.getElementById('analysisTripDistance');
    const analysisMileage = document.getElementById('analysisMileage');
    const analysisCostPerKm = document.getElementById('analysisCostPerKm');
    const efficiencyBadge = document.getElementById('fuelEfficiencyBadge');
    const odoNote = document.getElementById('fuelOdoNote');
    const prevOdoText = document.getElementById('fuelPrevOdoText');
    const odoDiffText = document.getElementById('fuelOdoDiffText');

    if (analysisLitres) analysisLitres.textContent = litres > 0 ? `${litres.toFixed(2)} L` : '0.00 L';
    if (analysisCost) analysisCost.textContent = formatCurrency(totalAmount);
    if (analysisRateTrend) analysisRateTrend.textContent = rate > 0 ? `₹${rate.toFixed(2)}/L` : '-';

    // Odometer & mileage analysis
    const prevOdo = getPreviousOdometer(vehicleId, fuelId);

    if (currentOdo && prevOdo && currentOdo > prevOdo) {
        const distance = currentOdo - prevOdo;
        if (analysisTripDistance) analysisTripDistance.textContent = `${distance.toLocaleString('en-IN')} km`;

        if (litres > 0) {
            const mileage = distance / litres;
            const costKm = totalAmount > 0 ? totalAmount / distance : (rate * litres) / distance;

            if (analysisMileage) analysisMileage.textContent = `${mileage.toFixed(1)} km/L`;
            if (analysisCostPerKm) analysisCostPerKm.textContent = `₹${costKm.toFixed(2)}/km`;

            if (efficiencyBadge) {
                if (mileage >= 13) {
                    efficiencyBadge.textContent = '🌟 Excellent Mileage';
                    efficiencyBadge.style.color = '#10b981';
                    efficiencyBadge.style.background = 'rgba(16, 185, 129, 0.15)';
                } else if (mileage >= 9.5) {
                    efficiencyBadge.textContent = '✅ Normal Mileage';
                    efficiencyBadge.style.color = '#3b82f6';
                    efficiencyBadge.style.background = 'rgba(59, 130, 246, 0.15)';
                } else {
                    efficiencyBadge.textContent = '⚠️ Heavy Consumption';
                    efficiencyBadge.style.color = '#ef4444';
                    efficiencyBadge.style.background = 'rgba(239, 68, 68, 0.15)';
                }
            }
        } else {
            if (analysisMileage) analysisMileage.textContent = '-';
            if (analysisCostPerKm) analysisCostPerKm.textContent = '-';
        }

        if (odoNote && prevOdoText && odoDiffText) {
            odoNote.style.display = 'flex';
            prevOdoText.textContent = `Previous: ${prevOdo.toLocaleString('en-IN')} km`;
            odoDiffText.textContent = `Distance: ${distance.toLocaleString('en-IN')} km`;
        }
    } else {
        if (analysisTripDistance) analysisTripDistance.textContent = currentOdo ? `${currentOdo.toLocaleString('en-IN')} km` : '-';
        if (analysisMileage) analysisMileage.textContent = '-';
        if (analysisCostPerKm) analysisCostPerKm.textContent = '-';
        if (efficiencyBadge) {
            efficiencyBadge.textContent = litres > 0 ? 'Cost Calculated' : 'Ready';
            efficiencyBadge.style.color = '#f59e0b';
            efficiencyBadge.style.background = 'rgba(245, 158, 11, 0.15)';
        }
        if (odoNote) {
            if (prevOdo) {
                odoNote.style.display = 'flex';
                prevOdoText.textContent = `Previous recorded: ${prevOdo.toLocaleString('en-IN')} km`;
                odoDiffText.textContent = currentOdo ? 'Enter reading > previous' : 'Enter current odometer for km/L';
            } else {
                odoNote.style.display = 'none';
            }
        }
    }
}

function calculateFuelTotal() {
    onFuelLitresInput();
}

function saveFuel(event) {
    event.preventDefault();
    const logs = getFuelLogs();
    const id = document.getElementById('fuelId').value;
    const litres = parseFloat(document.getElementById('fuelLitres').value) || 0;
    const rate = parseFloat(document.getElementById('fuelRate').value) || 0;
    const totalAmount = parseFloat(document.getElementById('fuelTotalAmount')?.value) || (litres * rate);

    const station = getSelectedFuelStation();
    const driver = getSelectedFuelDriver();

    const fuelData = {
        date: document.getElementById('fuelDate').value,
        vehicleId: document.getElementById('fuelVehicle').value,
        station,
        fuelType: document.getElementById('fuelType').value,
        litres,
        rate,
        totalAmount,
        odometer: document.getElementById('fuelOdometer').value ? parseFloat(document.getElementById('fuelOdometer').value) : null,
        driver,
        notes: document.getElementById('fuelNotes').value,
        updatedAt: new Date().toISOString()
    };

    const targetFuelId = id || generateUUID();
    fuelData.id = targetFuelId;

    if (id) {
        const index = logs.findIndex(f => f.id === id);
        if (index !== -1) {
            logs[index] = { ...logs[index], ...fuelData };
        }
        showToast('Fuel entry updated! ✅', 'success');
    } else {
        fuelData.createdAt = new Date().toISOString();
        logs.push(fuelData);
        const v = getVehicleById(fuelData.vehicleId);
        addNotification(`Fuel added: ${litres}L for ${v ? getVehicleDisplay(v) : 'vehicle'}`);
        showToast(`Fuel entry saved: ${litres.toFixed(1)}L @ ${formatCurrency(rate)}! ⛽`, 'success');
    }

    saveFuelLogs(logs);

    if (isSupabaseConnected) {
        uploadFuelToSupabase(fuelData);
        persistFleetToSupabase();
    }
    const submitBtn = (event && event.target) ? event.target.querySelector('button[type="submit"]') : document.querySelector('#fuelForm button[type="submit"]');
    animateButtonSuccess(submitBtn, '✓ Saved Successfully!', () => {
        closeFuelModal();
        renderFuelLogs();
        renderDashboard();
        renderVehicles();
        renderReports();
    });
}

function renderFuelLogs() {
    const logs = getFuelLogs();
    const container = document.getElementById('fuelList');

    // Fuel summary
    renderFuelSummary(logs);
    if (!container) return;

    if (logs.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1"><path d="M3 22V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16"/><path d="M13 10h4a2 2 0 0 1 2 2v8"/><line x1="3" y1="22" x2="23" y2="22"/></svg>
                <h3>No Fuel Records</h3>
                <p>Start tracking fuel expenses</p>
            </div>`;
        return;
    }

    const sortedLogs = [...logs].sort((a, b) => new Date(b.date) - new Date(a.date));
    container.innerHTML = sortedLogs.map(f => {
        const v = getVehicleById(f.vehicleId);
        const prevLog = sortedLogs.find(other => isVehicleMatch(other.vehicleId, f.vehicleId) && new Date(other.date) < new Date(f.date) && other.odometer);
        let mileageSnippet = '';
        if (prevLog && f.odometer && f.odometer > prevLog.odometer && f.litres > 0) {
            const dist = f.odometer - prevLog.odometer;
            const kmPerLitre = dist / f.litres;
            const costPerKm = f.totalAmount / dist;
            mileageSnippet = `
                <div style="margin-top:5px;display:flex;align-items:center;gap:8px;font-size:11px;flex-wrap:wrap;">
                    <span style="background:rgba(16,185,129,0.12);color:#10b981;padding:1px 7px;border-radius:4px;font-weight:700;">⚡ ${kmPerLitre.toFixed(1)} km/L</span>
                    <span style="color:var(--text-secondary);">📍 ${dist} km run</span>
                    <span style="color:var(--text-muted);">₹${costPerKm.toFixed(2)}/km</span>
                </div>`;
        } else if (f.odometer) {
            mileageSnippet = `<div style="margin-top:3px;font-size:11px;color:var(--text-muted);">Odometer: ${Number(f.odometer).toLocaleString('en-IN')} km</div>`;
        }

        return `
        <div class="fuel-item">
            <div class="fuel-item-icon">⛽</div>
            <div class="fuel-item-info">
                <div class="fuel-item-vehicle">${v ? getVehicleDisplay(v) : '-'}</div>
                <div class="fuel-item-details">${f.litres}L ${f.fuelType || 'diesel'} @ ₹${f.rate}/L${f.station ? ' • ' + f.station : ''}${f.driver ? ' • ' + f.driver : ''}</div>
                ${mileageSnippet}
            </div>
            <div class="fuel-item-right">
                <div class="fuel-item-amount" style="color:var(--red);">${formatCurrency(f.totalAmount)}</div>
                <div class="fuel-item-date">${formatDate(f.date)}</div>
            </div>
            <div class="fuel-item-actions">
                <button class="fuel-action-btn" onclick="openFuelModal('${f.id}')" title="Edit">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                </button>
                <button class="fuel-action-btn" onclick="deleteFuel('${f.id}')" title="Delete">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                </button>
            </div>
        </div>`;
    }).join('');
}

function renderFuelSummary(logs) {
    const summaryRow = document.getElementById('fuelSummaryRow');
    if (!summaryRow) return;
    const totalCost = logs.reduce((s, f) => s + (parseFloat(f.totalAmount) || 0), 0);
    const totalLitres = logs.reduce((s, f) => s + (parseFloat(f.litres) || 0), 0);
    const avgRate = logs.length > 0 && totalLitres > 0 ? totalCost / totalLitres : 0;

    summaryRow.innerHTML = `
        <div class="fuel-summary-card">
            <div class="fuel-summary-icon" style="background:var(--red-light);color:var(--red);">💰</div>
            <div>
                <span class="fuel-summary-label">Total Fuel Cost</span>
                <span class="fuel-summary-value">${formatCurrency(totalCost)}</span>
            </div>
        </div>
        <div class="fuel-summary-card">
            <div class="fuel-summary-icon" style="background:var(--blue-light);color:var(--blue);">⛽</div>
            <div>
                <span class="fuel-summary-label">Total Litres</span>
                <span class="fuel-summary-value">${totalLitres.toFixed(1)}L</span>
            </div>
        </div>
        <div class="fuel-summary-card">
            <div class="fuel-summary-icon" style="background:var(--purple-light);color:var(--purple);">📊</div>
            <div>
                <span class="fuel-summary-label">Avg Rate/Litre</span>
                <span class="fuel-summary-value">${avgRate > 0 ? '₹' + avgRate.toFixed(2) : '₹100.22'}</span>
            </div>
        </div>
        <div class="fuel-summary-card">
            <div class="fuel-summary-icon" style="background:rgba(16,185,129,0.15);color:#10b981;">📋</div>
            <div>
                <span class="fuel-summary-label">Fuel Entries</span>
                <span class="fuel-summary-value" style="color:#10b981;">${logs.length} Logs</span>
            </div>
        </div>`;
}

function filterFuel() {
    const vehicleFilter = document.getElementById('fuelVehicleFilter').value;
    const monthFilter = document.getElementById('fuelMonthFilter').value;

    let logs = getFuelLogs();

    if (vehicleFilter) {
        logs = logs.filter(f => f.vehicleId === vehicleFilter);
    }

    if (monthFilter !== '') {
        logs = logs.filter(f => new Date(f.date).getMonth() === parseInt(monthFilter));
    }

    renderFuelSummary(logs);

    const container = document.getElementById('fuelList');
    if (logs.length === 0) {
        container.innerHTML = '<div class="empty-state"><p>No matching fuel records found</p></div>';
        return;
    }

    const sortedLogs = [...logs].sort((a, b) => new Date(b.date) - new Date(a.date));
    container.innerHTML = sortedLogs.map(f => {
        const v = getVehicleById(f.vehicleId);
        return `
        <div class="fuel-item">
            <div class="fuel-item-icon">⛽</div>
            <div class="fuel-item-info">
                <div class="fuel-item-vehicle">${v ? getVehicleDisplay(v) : '-'}</div>
                <div class="fuel-item-details">${f.litres}L ${f.fuelType || 'diesel'} @ ₹${f.rate}/L${f.station ? ' • ' + f.station : ''}</div>
            </div>
            <div class="fuel-item-right">
                <div class="fuel-item-amount" style="color:var(--red);">${formatCurrency(f.totalAmount)}</div>
                <div class="fuel-item-date">${formatDate(f.date)}</div>
            </div>
            <div class="fuel-item-actions">
                <button class="fuel-action-btn" onclick="openFuelModal('${f.id}')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
                <button class="fuel-action-btn" onclick="event.stopPropagation(); deleteFuel('${f.id}');"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
            </div>
        </div>`;
    }).join('');
}

function deleteFuel(fuelId, skipConfirm = false) {
    if (!skipConfirm) {
        if (!confirm('Delete this fuel entry?')) return;
    }
    const cleanId = String(fuelId).trim();
    let logs = getFuelLogs();
    logs = logs.filter(f => String(f.id) !== cleanId);
    saveFuelLogs(logs);

    let deletedFuel = getStore('sm_deleted_fuel') || [];
    if (!deletedFuel.includes(cleanId)) {
        deletedFuel.push(cleanId);
        setStore('sm_deleted_fuel', deletedFuel);
    }

    if (isSupabaseConnected) {
        if (hasRelationalTables && isValidUUID(cleanId)) {
            supabaseDeleteById('fuel_logs', cleanId).then(({ error }) => {
                if (error) console.error('Failed to delete fuel from Supabase:', error);
            });
        }
        persistFleetToSupabase();
    }

    renderFuelLogs();
    renderDashboard();
    renderVehicles();
    renderReports();
    showToast('Fuel entry deleted successfully ✅', 'info');
}
window.deleteFuel = deleteFuel;


// ===== REPORTS & ANALYTICS (Weekly, Monthly, Annual, Custom) =====
let reportState = {
    period: 'this_month', // 'this_week' | 'last_week' | 'this_month' | 'last_month' | 'all_time' | 'custom'
    vehicleId: 'all',
    monthGranularity: 'week', // 'week' (W1-W5) or 'day' (1-31)
    customStart: '',
    customEnd: '',
    txnTab: 'bills' // 'bills' | 'fuel'
};

function formatISODate(d) {
    if (!d) return '';
    const date = new Date(d);
    if (isNaN(date.getTime())) return '';
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function getReportDateRange(period) {
    const now = new Date();
    let start, end, label, subLabel;

    if (period === 'this_week' || period === 'last_week') {
        const offset = period === 'this_week' ? 0 : -1;
        const d = new Date(now);
        const day = d.getDay(); // 0 is Sun, 1 is Mon
        const diff = d.getDate() - (day === 0 ? 6 : day - 1) + (offset * 7);
        start = new Date(d.setDate(diff));
        start.setHours(0, 0, 0, 0);

        end = new Date(start);
        end.setDate(start.getDate() + 6);
        end.setHours(23, 59, 59, 999);

        const startStr = start.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        const endStr = end.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        label = `${startStr} – ${endStr}`;
        subLabel = period === 'this_week' ? 'Current Week (7 Days)' : 'Previous Week (7 Days)';
    } else if (period === 'this_month' || period === 'last_month') {
        const offset = period === 'this_month' ? 0 : -1;
        const y = now.getFullYear();
        const m = now.getMonth() + offset;
        start = new Date(y, m, 1, 0, 0, 0, 0);
        end = new Date(y, m + 1, 0, 23, 59, 59, 999);

        const monthName = start.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
        const startStr = start.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
        const endStr = end.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        label = `${startStr} – ${endStr} (${monthName})`;
        subLabel = period === 'this_month' ? 'Current Month' : 'Previous Month';
    } else if (period === 'custom') {
        if (reportState.customStart && reportState.customEnd) {
            start = new Date(reportState.customStart + 'T00:00:00');
            end = new Date(reportState.customEnd + 'T23:59:59');
            const startStr = start.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
            const endStr = end.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
            label = `${startStr} – ${endStr}`;
            subLabel = 'Custom Date Filter';
        } else {
            start = new Date(now.getFullYear(), now.getMonth(), 1);
            end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
            label = 'Custom Range';
            subLabel = 'Select dates';
        }
    } else { // 'all_time'
        start = new Date(now.getFullYear(), 0, 1);
        end = new Date(now.getFullYear(), 11, 31, 23, 59, 59);
        label = `All Time (${now.getFullYear()} Annual)`;
        subLabel = 'Full Fleet Lifetime Records';
    }

    return {
        start,
        end,
        startISO: formatISODate(start),
        endISO: formatISODate(end),
        label,
        subLabel
    };
}

let reportPeriodUserChanged = false;

function syncReportPeriodControls(period) {
    // Update active tab buttons
    document.querySelectorAll('.report-period-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.period === period);
    });

    // Custom range inputs visibility
    const customPicker = document.getElementById('reportCustomPicker');
    if (customPicker) {
        customPicker.style.display = (period === 'custom') ? 'flex' : 'none';
        if (period === 'custom' && (!reportState.customStart || !reportState.customEnd)) {
            const now = new Date();
            const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
            const startISO = formatISODate(startOfMonth);
            const endISO = formatISODate(now);
            const sInput = document.getElementById('reportCustomStart');
            const eInput = document.getElementById('reportCustomEnd');
            if (sInput) sInput.value = startISO;
            if (eInput) eInput.value = endISO;
            reportState.customStart = startISO;
            reportState.customEnd = endISO;
        }
    }

    // Granularity toggle visibility
    const granToggle = document.getElementById('reportGranularityToggle');
    if (granToggle) {
        granToggle.style.display = (period === 'this_month' || period === 'last_month') ? 'flex' : 'none';
    }
}

function setReportPeriod(period) {
    reportPeriodUserChanged = true;
    reportState.period = period;
    syncReportPeriodControls(period);
    renderReports();
}

function setMonthGranularity(gran) {
    reportPeriodUserChanged = true;
    reportState.monthGranularity = gran;
    const weeklyBtn = document.getElementById('granWeeklyBtn');
    const dailyBtn = document.getElementById('granDailyBtn');
    if (weeklyBtn) weeklyBtn.classList.toggle('active', gran === 'week');
    if (dailyBtn) dailyBtn.classList.toggle('active', gran === 'day');
    renderReports();
}

function onReportVehicleChange() {
    const sel = document.getElementById('reportVehicleFilter');
    if (sel) {
        reportState.vehicleId = sel.value;
        renderReports();
    }
}

function applyCustomReportDates() {
    const start = document.getElementById('reportCustomStart')?.value;
    const end = document.getElementById('reportCustomEnd')?.value;
    if (start && end) {
        if (start > end) {
            showToast('Start date cannot be after end date', 'error');
            return;
        }
        reportPeriodUserChanged = true;
        reportState.customStart = start;
        reportState.customEnd = end;
        renderReports();
        showToast('Custom period applied 📅', 'info');
    }
}

function switchReportTxnTab(tab) {
    reportState.txnTab = tab;
    const pillBills = document.getElementById('pillShowBills');
    const pillFuel = document.getElementById('pillShowFuel');
    const pillSalary = document.getElementById('pillShowSalary');
    const pillService = document.getElementById('pillShowService');
    const billsSec = document.getElementById('reportBillsSection');
    const fuelSec = document.getElementById('reportFuelSection');
    const salarySec = document.getElementById('reportSalarySection');
    const serviceSec = document.getElementById('reportServiceSection');

    if (pillBills) pillBills.classList.toggle('active', tab === 'bills');
    if (pillFuel) pillFuel.classList.toggle('active', tab === 'fuel');
    if (pillSalary) pillSalary.classList.toggle('active', tab === 'salary');
    if (pillService) pillService.classList.toggle('active', tab === 'service');
    if (billsSec) billsSec.style.display = tab === 'bills' ? 'flex' : 'none';
    if (fuelSec) fuelSec.style.display = tab === 'fuel' ? 'flex' : 'none';
    if (salarySec) salarySec.style.display = tab === 'salary' ? 'flex' : 'none';
    if (serviceSec) serviceSec.style.display = tab === 'service' ? 'flex' : 'none';
    if (tab === 'salary' && typeof decorateReportSalaryLedger === 'function') decorateReportSalaryLedger();
}

function populateReportVehicleFilter() {
    const select = document.getElementById('reportVehicleFilter');
    if (!select) return;
    const vehicles = getVehicles();
    const currentVal = reportState.vehicleId || 'all';
    select.innerHTML = `<option value="all">All Fleet Vehicles (${vehicles.length})</option>` +
        vehicles.map(v => `<option value="${v.id}">${v.name} - ${v.number}</option>`).join('');
    select.value = currentVal;
}

function getFilteredReportData(period, vehicleId, allBills, allFuel, allSalaries, allServices) {
    const dateRange = getReportDateRange(period);
    let periodBills = allBills;
    let periodFuel = allFuel;
    let periodSalaries = allSalaries;
    let periodServices = allServices;

    if (period !== 'all_time') {
        periodBills = filterRecordsByIsoRange(allBills, dateRange.startISO, dateRange.endISO);
        periodFuel = filterRecordsByIsoRange(allFuel, dateRange.startISO, dateRange.endISO);
        periodSalaries = filterRecordsByIsoRange(allSalaries, dateRange.startISO, dateRange.endISO);
        periodServices = filterRecordsByIsoRange(allServices, dateRange.startISO, dateRange.endISO);
    }

    if (vehicleId !== 'all') {
        periodBills = periodBills.filter(b => isVehicleMatch(b.vehicleId, vehicleId));
        periodFuel = periodFuel.filter(f => isVehicleMatch(f.vehicleId, vehicleId));
        periodSalaries = periodSalaries.filter(s => !s.vehicleId || isVehicleMatch(s.vehicleId, vehicleId));
        periodServices = periodServices.filter(s => !s.vehicleId || isVehicleMatch(s.vehicleId, vehicleId));
    }

    return { dateRange, periodBills, periodFuel, periodSalaries, periodServices };
}

// ===== MAIN RENDER REPORTS =====
function renderReports() {
    populateReportVehicleFilter();

    const allBills = getBills();
    const allFuel = getFuelLogs();
    const vehicles = getVehicles();
    const allSalaries = getDriverSalaries();
    const allServices = typeof getVehicleServices === 'function' ? getVehicleServices() : [];

    let filtered = getFilteredReportData(
        reportState.period,
        reportState.vehicleId,
        allBills,
        allFuel,
        allSalaries,
        allServices
    );

    // Auto-select latest populated period on new month if current month has no records yet
    const hasAnyDbRecords = allBills.length > 0 || allFuel.length > 0 || allSalaries.length > 0 || allServices.length > 0;
    const currentSliceEmpty = filtered.periodBills.length === 0 &&
        filtered.periodFuel.length === 0 &&
        filtered.periodSalaries.length === 0 &&
        filtered.periodServices.length === 0;

    if (!reportPeriodUserChanged && reportState.period === 'this_month' && currentSliceEmpty && hasAnyDbRecords) {
        const lastMonthSlice = getFilteredReportData('last_month', reportState.vehicleId, allBills, allFuel, allSalaries, allServices);
        const lastMonthHasData = lastMonthSlice.periodBills.length > 0 ||
            lastMonthSlice.periodFuel.length > 0 ||
            lastMonthSlice.periodSalaries.length > 0 ||
            lastMonthSlice.periodServices.length > 0;

        reportState.period = lastMonthHasData ? 'last_month' : 'all_time';
        syncReportPeriodControls(reportState.period);
        filtered = lastMonthHasData
            ? lastMonthSlice
            : getFilteredReportData('all_time', reportState.vehicleId, allBills, allFuel, allSalaries, allServices);
    }

    const { dateRange, periodBills, periodFuel, periodSalaries, periodServices } = filtered;
    const rangeText = document.getElementById('reportRangeText');
    if (rangeText) {
        rangeText.textContent = `${dateRange.label} • ${dateRange.subLabel}`;
    }

    // Update Counts & Tags
    const pnlTag = document.getElementById('pnlPeriodTag');
    if (pnlTag) {
        const periodNames = {
            this_week: 'This Week',
            last_week: 'Last Week',
            this_month: 'This Month',
            last_month: 'Last Month',
            all_time: 'All Time',
            custom: 'Custom Range'
        };
        pnlTag.textContent = periodNames[reportState.period] || 'Selected Period';
    }

    renderPeriodKPIs(periodBills, periodFuel, vehicles, periodSalaries, periodServices);
    renderRevenueChart(periodBills, dateRange, reportState.period);
    renderFuelChart(periodFuel, dateRange, reportState.period);
    renderVehicleChart(vehicles, periodBills, periodFuel);
    renderPnLTable(vehicles, periodBills, periodFuel, periodSalaries, periodServices);
    renderPeriodTxnList(periodBills, periodFuel, periodSalaries, periodServices);
}

// ===== EXECUTIVE KPIS =====
function renderPeriodKPIs(bills, fuel, vehicles, salaries, services) {
    const container = document.getElementById('reportKpiRow');
    if (!container) return;

    if (!salaries) salaries = getDriverSalaries();
    if (!services) services = typeof getVehicleServices === 'function' ? getVehicleServices() : [];

    const stdBills = bills.filter(b => !b.isLocalIncome && b.tripType !== 'local');
    const localBills = bills.filter(b => b.isLocalIncome === true || b.tripType === 'local');
    const stdRevenue = stdBills.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
    const localRevenue = localBills.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
    const totalRevenue = stdRevenue + localRevenue;

    const totalFuelCost = fuel.reduce((s, f) => s + (parseFloat(f.totalAmount) || 0), 0);
    const totalLitres = fuel.reduce((s, f) => s + (parseFloat(f.litres) || 0), 0);

    const salaryBills = bills.filter(b => b.addToDriverSalary === true);
    const legacySalaryTotal = salaryBills.reduce((s, b) => {
        const amt = parseFloat(b.driverSalaryAmount);
        return s + (!isNaN(amt) && amt > 0 ? amt : (parseFloat(b.grandTotal) || 0));
    }, 0);
    const directSalaryTotal = (salaries || []).reduce((s, item) => s + (parseFloat(item.amount) || 0), 0);
    const totalDriverSalary = legacySalaryTotal + directSalaryTotal;
    const totalSalaryCount = salaryBills.length + (salaries || []).length;

    const totalServiceCost = (services || []).reduce((s, item) => s + (parseFloat(item.amount) || 0), 0);
    const totalServiceCount = (services || []).length;

    const totalOperatingExpenses = totalFuelCost + totalDriverSalary + totalServiceCost;
    const netProfit = totalRevenue - totalOperatingExpenses;
    const margin = totalRevenue > 0 ? ((netProfit / totalRevenue) * 100).toFixed(1) : '0.0';
    const totalPending = bills.reduce((s, b) => s + (parseFloat(b.balance) || 0), 0);

    // Mileage calculation
    let totalKm = 0;
    vehicles.forEach(v => {
        const vFuel = fuel.filter(f => isItemForVehicle(f.vehicleId, v) && f.odometer > 0)
                          .sort((a, b) => parseFloat(a.odometer) - parseFloat(b.odometer));
        if (vFuel.length >= 2) {
            totalKm += (parseFloat(vFuel[vFuel.length - 1].odometer) - parseFloat(vFuel[0].odometer));
        }
    });
    const avgMileage = (totalKm > 0 && totalLitres > 0) ? (totalKm / totalLitres).toFixed(1) + ' km/L' : (totalLitres > 0 ? `${totalLitres.toFixed(0)} L used` : '—');

    container.innerHTML = `
        <div class="report-kpi-card">
            <div class="report-kpi-icon orange">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
            </div>
            <div class="report-kpi-content">
                <div class="report-kpi-title">Gross Revenue</div>
                <div class="report-kpi-val">${formatCurrency(totalRevenue)}</div>
                <div class="report-kpi-sub">${stdBills.length} Std (${formatCurrency(stdRevenue)}) • ${localBills.length} Local</div>
            </div>
        </div>

        <div class="report-kpi-card">
            <div class="report-kpi-icon" style="background:rgba(245, 158, 11, 0.12);color:#f59e0b;">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            </div>
            <div class="report-kpi-content">
                <div class="report-kpi-title">Local Trip Income</div>
                <div class="report-kpi-val" style="color:#f59e0b;">${formatCurrency(localRevenue)}</div>
                <div class="report-kpi-sub">${localBills.length} Local dispatch${localBills.length === 1 ? '' : 'es'}</div>
            </div>
        </div>

        <div class="report-kpi-card">
            <div class="report-kpi-icon red">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 22V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16"/><path d="M13 10h4a2 2 0 0 1 2 2v8"/><line x1="3" y1="22" x2="23" y2="22"/></svg>
            </div>
            <div class="report-kpi-content">
                <div class="report-kpi-title">Fuel Expenses</div>
                <div class="report-kpi-val">${formatCurrency(totalFuelCost)}</div>
                <div class="report-kpi-sub">${totalLitres.toFixed(1)} Litres diesel</div>
            </div>
        </div>

        <div class="report-kpi-card">
            <div class="report-kpi-icon teal">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>
            </div>
            <div class="report-kpi-content">
                <div class="report-kpi-title">Driver Salary</div>
                <div class="report-kpi-val" style="color:#0ea5e9;">${formatCurrency(totalDriverSalary)}</div>
                <div class="report-kpi-sub">${totalSalaryCount} Payout${totalSalaryCount === 1 ? '' : 's'} (Expense)</div>
            </div>
        </div>

        <div class="report-kpi-card">
            <div class="report-kpi-icon orange" style="background:rgba(239,82,38,0.15);color:var(--orange);">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
            </div>
            <div class="report-kpi-content">
                <div class="report-kpi-title">Service & Repairs</div>
                <div class="report-kpi-val" style="color:var(--orange);">${formatCurrency(totalServiceCost)}</div>
                <div class="report-kpi-sub">${totalServiceCount} Maintenance log${totalServiceCount === 1 ? '' : 's'}</div>
            </div>
        </div>

        <div class="report-kpi-card">
            <div class="report-kpi-icon ${netProfit >= 0 ? 'green' : 'red'}">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>
            </div>
            <div class="report-kpi-content">
                <div class="report-kpi-title">${netProfit >= 0 ? 'Net Profit' : 'Net Loss'}</div>
                <div class="report-kpi-val" style="color:${netProfit >= 0 ? 'var(--green)' : 'var(--red)'};">${formatCurrency(netProfit)}</div>
                <span class="report-kpi-badge ${netProfit >= 0 ? 'profit' : 'loss'}">${netProfit >= 0 ? '+' : ''}${margin}% Margin</span>
            </div>
        </div>

        <div class="report-kpi-card">
            <div class="report-kpi-icon" style="background:rgba(16, 185, 129, 0.12);color:var(--green);">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            </div>
            <div class="report-kpi-content">
                <div class="report-kpi-title">Fleet Efficiency</div>
                <div class="report-kpi-val" style="color:var(--green);">${avgMileage}</div>
                <div class="report-kpi-sub">${totalKm > 0 ? `${totalKm.toFixed(0)} km recorded` : 'Fleet consumption'}</div>
            </div>
        </div>

        <div class="report-kpi-card">
            <div class="report-kpi-icon purple">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            </div>
            <div class="report-kpi-content">
                <div class="report-kpi-title">Pending Dues</div>
                <div class="report-kpi-val" style="color:${totalPending > 0 ? 'var(--orange)' : 'var(--green)'};">${formatCurrency(totalPending)}</div>
                <div class="report-kpi-sub">Uncollected customer balance</div>
            </div>
        </div>
    `;
}

// ===== DYNAMIC REVENUE CHART =====
function renderRevenueChart(bills, dateRange, period) {
    const container = document.getElementById('revenueChart');
    const titleEl = document.getElementById('revenueChartTitle');
    const totalEl = document.getElementById('revenueChartTotal');
    if (!container) return;

    let buckets = [];
    const totalRev = bills.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
    if (totalEl) totalEl.textContent = formatCurrency(totalRev);

    if (period === 'this_week' || period === 'last_week') {
        if (titleEl) titleEl.textContent = `Daily Revenue (${period === 'this_week' ? 'This Week' : 'Last Week'})`;
        const curr = new Date(dateRange.start);
        for (let i = 0; i < 7; i++) {
            const dateISO = formatISODate(curr);
            const dayName = curr.toLocaleDateString('en-IN', { weekday: 'short' });
            const dayNum = String(curr.getDate()).padStart(2, '0');
            buckets.push({
                key: dateISO,
                label: `${dayName} ${dayNum}`,
                amount: 0
            });
            curr.setDate(curr.getDate() + 1);
        }
        bills.forEach(b => {
            const d = (b.date || '').split('T')[0];
            const bk = buckets.find(item => item.key === d);
            if (bk) bk.amount += parseFloat(b.grandTotal) || 0;
        });
    } else if (period === 'this_month' || period === 'last_month') {
        const monthName = dateRange.start.toLocaleDateString('en-IN', { month: 'short' });
        if (reportState.monthGranularity === 'day') {
            if (titleEl) titleEl.textContent = `Daily Revenue (${monthName} 1–${dateRange.end.getDate()})`;
            const daysInMonth = dateRange.end.getDate();
            for (let i = 1; i <= daysInMonth; i++) {
                const dayStr = String(i).padStart(2, '0');
                const curr = new Date(dateRange.start.getFullYear(), dateRange.start.getMonth(), i);
                buckets.push({
                    key: formatISODate(curr),
                    label: dayStr,
                    amount: 0
                });
            }
            bills.forEach(b => {
                const d = (b.date || '').split('T')[0];
                const bk = buckets.find(item => item.key === d);
                if (bk) bk.amount += parseFloat(b.grandTotal) || 0;
            });
        } else {
            if (titleEl) titleEl.textContent = `Weekly Revenue (${monthName} Breakdown)`;
            const daysInMonth = dateRange.end.getDate();
            buckets = [
                { label: 'W1 (1-7)', startDay: 1, endDay: 7, amount: 0 },
                { label: 'W2 (8-14)', startDay: 8, endDay: 14, amount: 0 },
                { label: 'W3 (15-21)', startDay: 15, endDay: 21, amount: 0 },
                { label: 'W4 (22-28)', startDay: 22, endDay: 28, amount: 0 }
            ];
            if (daysInMonth > 28) {
                buckets.push({ label: `W5 (29-${daysInMonth})`, startDay: 29, endDay: daysInMonth, amount: 0 });
            }
            bills.forEach(b => {
                const d = new Date(b.date);
                const day = d.getDate();
                const bk = buckets.find(item => day >= item.startDay && day <= item.endDay);
                if (bk) bk.amount += parseFloat(b.grandTotal) || 0;
            });
        }
    } else { // all_time or custom
        if (titleEl) titleEl.textContent = period === 'all_time' ? 'Annual Monthly Revenue' : 'Revenue Breakdown';
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        buckets = months.map(m => ({ label: m, amount: 0 }));
        bills.forEach(b => {
            const m = new Date(b.date).getMonth();
            if (m >= 0 && m < 12) buckets[m].amount += parseFloat(b.grandTotal) || 0;
        });
    }

    const maxVal = Math.max(...buckets.map(b => b.amount), 1);

    const minWidthStyle = buckets.length > 14 ? `style="min-width:${buckets.length * 24}px;"` : '';
    container.innerHTML = `
        <div class="chart-bars" ${minWidthStyle}>
            ${buckets.map(b => `
                <div class="chart-bar-wrap" title="${b.label}: ${formatCurrency(b.amount)}">
                    <span class="chart-bar-value">${b.amount > 0 ? (b.amount >= 1000 ? '₹' + (b.amount / 1000).toFixed(1) + 'k' : '₹' + b.amount) : ''}</span>
                    <div class="chart-bar orange" style="height: ${Math.max((b.amount / maxVal) * 140, 4)}px;"></div>
                    <span class="chart-bar-label">${b.label}</span>
                </div>
            `).join('')}
        </div>
    `;
}

// ===== DYNAMIC FUEL CHART =====
function renderFuelChart(fuel, dateRange, period) {
    const container = document.getElementById('fuelChart');
    const titleEl = document.getElementById('fuelChartTitle');
    const totalEl = document.getElementById('fuelChartTotal');
    if (!container) return;

    let buckets = [];
    const totalFuel = fuel.reduce((s, f) => s + (parseFloat(f.totalAmount) || 0), 0);
    if (totalEl) totalEl.textContent = formatCurrency(totalFuel);

    if (period === 'this_week' || period === 'last_week') {
        if (titleEl) titleEl.textContent = `Daily Fuel (${period === 'this_week' ? 'This Week' : 'Last Week'})`;
        const curr = new Date(dateRange.start);
        for (let i = 0; i < 7; i++) {
            const dateISO = formatISODate(curr);
            const dayName = curr.toLocaleDateString('en-IN', { weekday: 'short' });
            const dayNum = String(curr.getDate()).padStart(2, '0');
            buckets.push({
                key: dateISO,
                label: `${dayName} ${dayNum}`,
                amount: 0
            });
            curr.setDate(curr.getDate() + 1);
        }
        fuel.forEach(f => {
            const d = (f.date || '').split('T')[0];
            const bk = buckets.find(item => item.key === d);
            if (bk) bk.amount += parseFloat(f.totalAmount) || 0;
        });
    } else if (period === 'this_month' || period === 'last_month') {
        const monthName = dateRange.start.toLocaleDateString('en-IN', { month: 'short' });
        if (reportState.monthGranularity === 'day') {
            if (titleEl) titleEl.textContent = `Daily Fuel (${monthName} 1–${dateRange.end.getDate()})`;
            const daysInMonth = dateRange.end.getDate();
            for (let i = 1; i <= daysInMonth; i++) {
                const dayStr = String(i).padStart(2, '0');
                const curr = new Date(dateRange.start.getFullYear(), dateRange.start.getMonth(), i);
                buckets.push({
                    key: formatISODate(curr),
                    label: dayStr,
                    amount: 0
                });
            }
            fuel.forEach(f => {
                const d = (f.date || '').split('T')[0];
                const bk = buckets.find(item => item.key === d);
                if (bk) bk.amount += parseFloat(f.totalAmount) || 0;
            });
        } else {
            if (titleEl) titleEl.textContent = `Weekly Fuel (${monthName} Breakdown)`;
            const daysInMonth = dateRange.end.getDate();
            buckets = [
                { label: 'W1 (1-7)', startDay: 1, endDay: 7, amount: 0 },
                { label: 'W2 (8-14)', startDay: 8, endDay: 14, amount: 0 },
                { label: 'W3 (15-21)', startDay: 15, endDay: 21, amount: 0 },
                { label: 'W4 (22-28)', startDay: 22, endDay: 28, amount: 0 }
            ];
            if (daysInMonth > 28) {
                buckets.push({ label: `W5 (29-${daysInMonth})`, startDay: 29, endDay: daysInMonth, amount: 0 });
            }
            fuel.forEach(f => {
                const d = new Date(f.date);
                const day = d.getDate();
                const bk = buckets.find(item => day >= item.startDay && day <= item.endDay);
                if (bk) bk.amount += parseFloat(f.totalAmount) || 0;
            });
        }
    } else { // all_time or custom
        if (titleEl) titleEl.textContent = period === 'all_time' ? 'Annual Monthly Fuel' : 'Fuel Expense Breakdown';
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        buckets = months.map(m => ({ label: m, amount: 0 }));
        fuel.forEach(f => {
            const m = new Date(f.date).getMonth();
            if (m >= 0 && m < 12) buckets[m].amount += parseFloat(f.totalAmount) || 0;
        });
    }

    const maxVal = Math.max(...buckets.map(b => b.amount), 1);

    const minWidthStyle = buckets.length > 14 ? `style="min-width:${buckets.length * 24}px;"` : '';
    container.innerHTML = `
        <div class="chart-bars" ${minWidthStyle}>
            ${buckets.map(b => `
                <div class="chart-bar-wrap" title="${b.label}: ${formatCurrency(b.amount)}">
                    <span class="chart-bar-value">${b.amount > 0 ? (b.amount >= 1000 ? '₹' + (b.amount / 1000).toFixed(1) + 'k' : '₹' + b.amount) : ''}</span>
                    <div class="chart-bar green" style="height: ${Math.max((b.amount / maxVal) * 140, 4)}px;"></div>
                    <span class="chart-bar-label">${b.label}</span>
                </div>
            `).join('')}
        </div>
    `;
}

// ===== VEHICLE PERFORMANCE CHART =====
function renderVehicleChart(vehicles, bills, fuel) {
    const container = document.getElementById('vehicleChart');
    if (!container) return;

    const totalFleetRev = bills.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);

    const earnings = vehicles.map(v => {
        const amount = bills.filter(b => isItemForVehicle(b.vehicleId, v)).reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
        const fuelAmt = fuel.filter(f => isItemForVehicle(f.vehicleId, v)).reduce((s, f) => s + (parseFloat(f.totalAmount) || 0), 0);
        const share = totalFleetRev > 0 ? ((amount / totalFleetRev) * 100).toFixed(1) : 0;
        return { vehicle: v, amount, fuelAmt, share };
    });

    const maxVal = Math.max(...earnings.map(e => e.amount), 1);
    const colors = ['var(--orange)', 'var(--blue)', 'var(--green)', 'var(--purple)'];

    container.innerHTML = earnings.map((e, i) => `
        <div class="vehicle-earning-item">
            <span class="ve-name">
                <strong>${e.vehicle.name}</strong><br>
                <small style="color:var(--text-muted);font-family:monospace;">${e.vehicle.number}</small>
            </span>
            <div class="ve-bar-wrap">
                <div class="ve-bar" style="width: ${(e.amount / maxVal) * 100}%; background: ${colors[i % colors.length]};"></div>
            </div>
            <div style="text-align:right;">
                <div class="ve-amount">${formatCurrency(e.amount)}</div>
                <small style="font-size:11px;color:var(--text-muted);">${e.share}% fleet</small>
            </div>
        </div>
    `).join('');
}

// ===== PERIOD P&L TABLE =====
function renderPnLTable(vehicles, bills, fuel, salaries, services) {
    const container = document.getElementById('pnlTable');
    if (!container) return;

    if (!salaries) salaries = getDriverSalaries();
    if (!services) services = typeof getVehicleServices === 'function' ? getVehicleServices() : [];

    let targetVehicles = vehicles;
    const isSingleVehicle = reportState.vehicleId && reportState.vehicleId !== 'all';
    if (isSingleVehicle) {
        targetVehicles = vehicles.filter(v => isItemForVehicle(reportState.vehicleId, v) || isVehicleMatch(v.id, reportState.vehicleId));
        if (targetVehicles.length === 0) targetVehicles = vehicles;
    }

    let totalBillsCount = 0;
    let totalStdCount = 0;
    let totalLocalCount = 0;
    let totalRevenue = 0;
    let totalLocalRevenue = 0;
    let totalLitres = 0;
    let totalFuel = 0;
    let totalDriverSalary = 0;
    let totalServiceExpense = 0;

    let tableRows = targetVehicles.map(v => {
        const vBills = bills.filter(b => isItemForVehicle(b.vehicleId, v));
        const vFuel = fuel.filter(f => isItemForVehicle(f.vehicleId, v));
        const vSalaries = (salaries || []).filter(s => isItemForVehicle(s.vehicleId, v));
        const vServices = (services || []).filter(s => isItemForVehicle(s.vehicleId, v));

        const vStd = vBills.filter(b => !b.isLocalIncome && b.tripType !== 'local');
        const vLocal = vBills.filter(b => b.isLocalIncome === true || b.tripType === 'local');

        const revenue = vBills.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
        const localRev = vLocal.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
        const fuelCost = vFuel.reduce((s, f) => s + (parseFloat(f.totalAmount) || 0), 0);
        const litres = vFuel.reduce((s, f) => s + (parseFloat(f.litres) || 0), 0);
        const serviceCost = vServices.reduce((s, item) => s + (parseFloat(item.amount) || 0), 0);

        const legacySalary = vBills.reduce((s, b) => {
            if (b.addToDriverSalary) {
                const amt = parseFloat(b.driverSalaryAmount);
                return s + (!isNaN(amt) && amt > 0 ? amt : (parseFloat(b.grandTotal) || 0));
            }
            return s;
        }, 0);
        const directSalary = vSalaries.reduce((sum, s) => sum + (parseFloat(s.amount) || 0), 0);
        const driverSalary = legacySalary + directSalary;

        const totalExpenses = fuelCost + driverSalary + serviceCost;
        const profit = revenue - totalExpenses;
        const margin = revenue > 0 ? ((profit / revenue) * 100).toFixed(1) + '%' : '0.0%';

        totalBillsCount += vBills.length;
        totalStdCount += vStd.length;
        totalLocalCount += vLocal.length;
        totalRevenue += revenue;
        totalLocalRevenue += localRev;
        totalLitres += litres;
        totalFuel += fuelCost;
        totalDriverSalary += driverSalary;
        totalServiceExpense += serviceCost;

        return `
            <tr>
                <td><strong>${v.name}</strong> <span style="font-size:11px;color:var(--text-muted);font-family:monospace;">(${v.number})</span></td>
                <td style="text-align:center;">
                    ${vBills.length}
                    <div style="font-size:10px;color:var(--text-muted);margin-top:2px;">
                        <span>${vStd.length} std</span> ${vLocal.length > 0 ? `• <span style="color:var(--orange);font-weight:700;">${vLocal.length} local</span>` : ''}
                    </div>
                </td>
                <td>
                    <div style="color:var(--green);font-weight:700;">${formatCurrency(revenue)}</div>
                    ${localRev > 0 ? `<div style="font-size:10px;color:var(--orange);">Local: ${formatCurrency(localRev)}</div>` : ''}
                </td>
                <td style="color:var(--red);font-weight:600;">
                    ${formatCurrency(fuelCost)}
                    <div style="font-size:10px;color:var(--text-muted);">${litres.toFixed(1)} L</div>
                </td>
                <td style="color:#0ea5e9;font-weight:600;">
                    ${driverSalary > 0 ? formatCurrency(driverSalary) : '—'}
                </td>
                <td style="color:var(--orange);font-weight:600;">
                    ${serviceCost > 0 ? formatCurrency(serviceCost) : '—'}
                </td>
                <td style="color:var(--text-secondary);font-weight:600;">
                    ${formatCurrency(totalExpenses)}
                </td>
                <td class="${profit >= 0 ? 'profit' : 'loss'}">${formatCurrency(profit)}</td>
                <td style="font-weight:700;color:${profit >= 0 ? 'var(--green)' : 'var(--red)'};">${profit >= 0 ? '+' : ''}${margin}</td>
            </tr>`;
    }).join('');

    // General / unassigned fleet salaries (only in fleet total if not single vehicle)
    if (!isSingleVehicle) {
        const generalSalaries = (salaries || []).filter(s => !s.vehicleId || !vehicles.some(v => isItemForVehicle(s.vehicleId, v)));
        const generalSalaryTotal = generalSalaries.reduce((sum, s) => sum + (parseFloat(s.amount) || 0), 0);
        totalDriverSalary += generalSalaryTotal;
    }

    const totalFleetExpenses = totalFuel + totalDriverSalary + totalServiceExpense;
    const totalProfit = totalRevenue - totalFleetExpenses;
    const totalMargin = totalRevenue > 0 ? ((totalProfit / totalRevenue) * 100).toFixed(1) + '%' : '0.0%';

    const totalTitle = isSingleVehicle 
        ? `SUBTOTAL (${targetVehicles[0]?.name || ''} ${targetVehicles[0]?.number || ''})` 
        : 'TOTAL FLEET';

    container.innerHTML = `
    <table>
        <thead>
            <tr>
                <th>Vehicle</th>
                <th style="text-align:center;">Trips (Std / Local)</th>
                <th>Gross Revenue</th>
                <th>Fuel Cost</th>
                <th>Driver Salary</th>
                <th style="color:var(--orange);">Service Expense</th>
                <th>Total Expenses</th>
                <th>Net Profit / Loss</th>
                <th>Margin %</th>
            </tr>
        </thead>
        <tbody>
            ${tableRows}
            <tr style="font-weight:800;border-top:2px solid var(--border);background:var(--bg-surface);">
                <td>${totalTitle}</td>
                <td style="text-align:center;">
                    ${totalBillsCount}
                    <div style="font-size:10px;color:var(--text-muted);margin-top:2px;">
                        ${totalStdCount} std • <span style="color:var(--orange);">${totalLocalCount} local</span>
                    </div>
                </td>
                <td>
                    <div style="color:var(--green);">${formatCurrency(totalRevenue)}</div>
                    ${totalLocalRevenue > 0 ? `<div style="font-size:10px;color:var(--orange);">Local: ${formatCurrency(totalLocalRevenue)}</div>` : ''}
                </td>
                <td style="color:var(--red);">
                    ${formatCurrency(totalFuel)}
                    <div style="font-size:10px;color:var(--text-muted);">${totalLitres.toFixed(1)} L</div>
                </td>
                <td style="color:#0ea5e9;">${formatCurrency(totalDriverSalary)}</td>
                <td style="color:var(--orange);font-weight:700;">${formatCurrency(totalServiceExpense)}</td>
                <td style="color:var(--text-secondary);">${formatCurrency(totalFleetExpenses)}</td>
                <td class="${totalProfit >= 0 ? 'profit' : 'loss'}">${formatCurrency(totalProfit)}</td>
                <td style="color:${totalProfit >= 0 ? 'var(--green)' : 'var(--red)'};">${totalProfit >= 0 ? '+' : ''}${totalMargin}</td>
            </tr>
        </tbody>
    </table>`;
}

// ===== PERIOD TRANSACTION DRILLDOWN LIST =====
function renderPeriodTxnList(bills, fuel, salaries, services) {
    if (!bills) {
        const dateRange = getReportDateRange(reportState.period);
        let b = getBills();
        let f = getFuelLogs();
        let s = getDriverSalaries();
        let srv = typeof getVehicleServices === 'function' ? getVehicleServices() : [];
        if (reportState.period !== 'all_time') {
            b = b.filter(item => { const d = (item.date || '').split('T')[0]; return d >= dateRange.startISO && d <= dateRange.endISO; });
            f = f.filter(item => { const d = (item.date || '').split('T')[0]; return d >= dateRange.startISO && d <= dateRange.endISO; });
            s = s.filter(item => { const d = (item.date || '').split('T')[0]; return d >= dateRange.startISO && d <= dateRange.endISO; });
            srv = srv.filter(item => { const d = (item.date || '').split('T')[0]; return d >= dateRange.startISO && d <= dateRange.endISO; });
        }
        if (reportState.vehicleId !== 'all') {
            b = b.filter(item => isVehicleMatch(item.vehicleId, reportState.vehicleId));
            f = f.filter(item => isVehicleMatch(item.vehicleId, reportState.vehicleId));
            s = s.filter(item => !item.vehicleId || isVehicleMatch(item.vehicleId, reportState.vehicleId));
            srv = srv.filter(item => !item.vehicleId || isVehicleMatch(item.vehicleId, reportState.vehicleId));
        }
        bills = b; fuel = f; salaries = s; services = srv;
    }
    if (!fuel) fuel = getFuelLogs();
    if (!salaries) salaries = getDriverSalaries();
    if (!services) services = typeof getVehicleServices === 'function' ? getVehicleServices() : [];

    switchReportTxnTab(reportState.txnTab || 'bills');

    const billsSec = document.getElementById('reportBillsSection');
    const fuelSec = document.getElementById('reportFuelSection');
    const salarySec = document.getElementById('reportSalarySection');
    const serviceSec = document.getElementById('reportServiceSection');
    const bCount = document.getElementById('periodBillsCount');
    const fCount = document.getElementById('periodFuelCount');
    const sCount = document.getElementById('periodSalaryCount');
    const srvCount = document.getElementById('periodServiceCount');

    // Build unified salary list: direct driver salary payouts + any legacy bill-linked salaries
    const legacySalaryBills = bills.filter(b => b.addToDriverSalary === true);
    const combinedSalaries = [
        ...salaries.map(s => ({
            id: s.id,
            isDirect: true,
            date: s.date,
            driverName: s.driverName || 'Kumar',
            amount: parseFloat(s.amount) || 0,
            status: s.status || 'paid',
            vehicleId: s.vehicleId,
            notes: s.notes || ''
        })),
        ...legacySalaryBills.map(b => ({
            id: b.id,
            isDirect: false,
            billNumber: b.billNumber,
            date: b.date,
            driverName: b.driverName || 'Assigned Driver',
            amount: parseFloat(b.driverSalaryAmount) || parseFloat(b.grandTotal) || 0,
            status: b.driverSalaryStatus || 'paid',
            vehicleId: b.vehicleId,
            notes: b.notes || ''
        }))
    ];

    if (bCount) bCount.textContent = bills.length;
    if (fCount) fCount.textContent = fuel.length;
    if (sCount) sCount.textContent = combinedSalaries.length;
    if (srvCount) srvCount.textContent = services.length;

    if (billsSec) {
        if (bills.length === 0) {
            billsSec.innerHTML = '<div class="empty-state" style="padding:20px;text-align:center;color:var(--text-muted);"><p>No billing records found for this period</p></div>';
        } else {
            const sortedBills = [...bills].sort((a, b) => new Date(b.date) - new Date(a.date));
            billsSec.innerHTML = sortedBills.map(b => {
                const v = getVehicleById(b.vehicleId);
                const isLocal = Boolean(b.isLocalIncome || b.tripType === 'local');
                const hasSalary = Boolean(b.addToDriverSalary);
                const salaryAmt = parseFloat(b.driverSalaryAmount) || parseFloat(b.grandTotal) || 0;
                const salStatus = b.driverSalaryStatus || 'paid';

                return `
                    <div class="report-txn-item" onclick="viewBill('${b.id}')" style="cursor:pointer;" title="Click to view invoice">
                        <div class="report-txn-left">
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                <span class="report-txn-main">${b.billNumber} • ${isLocal ? '⚡ Local Income Run' : (b.customerName || 'Standard Consignment')}</span>
                                ${isLocal ? `<span class="badge-tag-local">⚡ Local</span>` : ''}
                                ${hasSalary ? `<span class="badge-tag-salary">👤 Driver: ${b.driverName || 'Assigned'} (${formatCurrency(salaryAmt)}) <span class="${salStatus === 'unpaid' ? 'badge-salary-unpaid' : 'badge-salary-paid'}" style="margin-left:2px;font-size:9px;padding:1px 5px;">${salStatus.toUpperCase()}</span></span>` : ''}
                            </div>
                            <span class="report-txn-sub">${formatDate(b.date)} | ${v ? v.name + ' (' + v.number + ')' : '-'} | ${isLocal ? '⚡ Local Run' : `${b.fromLocation || ''} → ${b.toLocation || ''}`}</span>
                        </div>
                        <div class="report-txn-right">
                            <span class="report-txn-amount revenue">${formatCurrency(b.grandTotal)}</span>
                            <span class="report-txn-sub" style="color:${b.balance > 0 ? 'var(--red)' : 'var(--green)'};">${b.balance > 0 ? 'Due: ' + formatCurrency(b.balance) : 'Paid'}</span>
                        </div>
                    </div>
                `;
            }).join('');
        }
    }

    if (fuelSec) {
        if (fuel.length === 0) {
            fuelSec.innerHTML = '<div class="empty-state" style="padding:20px;text-align:center;color:var(--text-muted);"><p>No fuel expense records found for this period</p></div>';
        } else {
            const sortedFuel = [...fuel].sort((a, b) => new Date(b.date) - new Date(a.date));
            fuelSec.innerHTML = sortedFuel.map(f => {
                const v = getVehicleById(f.vehicleId);
                return `
                    <div class="report-txn-item" onclick="openFuelModal('${f.id}')" style="cursor:pointer;" title="Click to view/edit fuel entry">
                        <div class="report-txn-left">
                            <span class="report-txn-main">${parseFloat(f.litres).toFixed(1)} L Diesel @ ${formatCurrency(f.rate)}/L</span>
                            <span class="report-txn-sub">${formatDate(f.date)} | ${v ? v.name + ' (' + v.number + ')' : '-'} | ${f.station || 'Fuel Station'}</span>
                        </div>
                        <div class="report-txn-right">
                            <span class="report-txn-amount fuel">${formatCurrency(f.totalAmount)}</span>
                            <span class="report-txn-sub">${f.odometer ? 'Odo: ' + f.odometer + ' km' : 'Refill'}</span>
                        </div>
                    </div>
                `;
            }).join('');
        }
    }

    if (salarySec) {
        if (combinedSalaries.length === 0) {
            salarySec.innerHTML = `
                <div class="empty-state" style="padding:24px 20px;text-align:center;color:var(--text-muted);">
                    <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" style="margin-bottom:8px;opacity:0.6;"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                    <p style="margin:0 0 12px 0;">No driver salary payout records found for this period</p>
                    <button type="button" class="btn-primary-app btn-sm" onclick="openDriverSalaryModal()" style="background:linear-gradient(135deg, #10B981, #059669);border-color:rgba(16,185,129,0.4);">
                        Add Driver Salary
                    </button>
                </div>`;
        } else {
            const totalSalaryAmt = combinedSalaries.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);
            const paidSalaries = combinedSalaries.filter(item => item.status !== 'unpaid');
            const unpaidSalaries = combinedSalaries.filter(item => item.status === 'unpaid');
            const paidSalaryAmt = paidSalaries.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);
            const unpaidSalaryAmt = unpaidSalaries.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);

            let filteredSalary = combinedSalaries;
            if (reportSalarySubFilter === 'paid') {
                filteredSalary = paidSalaries;
            } else if (reportSalarySubFilter === 'unpaid') {
                filteredSalary = unpaidSalaries;
            }

            if (reportSalaryDriverFilter !== 'all') {
                filteredSalary = filteredSalary.filter(item => (item.driverName || '').trim().toLowerCase() === reportSalaryDriverFilter.toLowerCase());
            }

            const sortedSalary = [...filteredSalary].sort((a, b) => new Date(b.date) - new Date(a.date));
            const periodDrivers = Array.from(new Set(combinedSalaries.map(item => (item.driverName || 'Driver').trim()))).sort();

            let html = `
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px;">
                    <div style="font-size:12px;color:var(--text-muted);font-weight:600;">
                        <span>Driver Salary Ledger (Operating Expenses)</span>
                    </div>
                    <button type="button" class="btn-primary-app btn-sm" onclick="openDriverSalaryModal()" style="background:linear-gradient(135deg, #10B981, #059669);font-size:11px;padding:5px 12px;border-color:rgba(16,185,129,0.4);">
                        Add Driver Salary
                    </button>
                </div>

                <div class="salary-report-summary-bar">
                    <div class="salary-summary-box">
                        <span class="salary-summary-label">Total Salary</span>
                        <span class="salary-summary-amount">${formatCurrency(totalSalaryAmt)}</span>
                        <span style="font-size:11px;color:var(--text-muted);">${combinedSalaries.length} records</span>
                    </div>
                    <div class="salary-summary-box">
                        <span class="salary-summary-label">✓ Paid to Driver</span>
                        <span class="salary-summary-amount paid">${formatCurrency(paidSalaryAmt)}</span>
                        <span style="font-size:11px;color:#10b981;">${paidSalaries.length} disbursed</span>
                    </div>
                    <div class="salary-summary-box">
                        <span class="salary-summary-label">⏳ Unpaid (Pending)</span>
                        <span class="salary-summary-amount unpaid">${formatCurrency(unpaidSalaryAmt)}</span>
                        <span style="font-size:11px;color:#f59e0b;">${unpaidSalaries.length} pending payout</span>
                    </div>
                </div>

                <div class="salary-filter-tabs">
                    <span style="font-size:11px;font-weight:700;color:var(--text-muted);margin-right:4px;">Filter List:</span>
                    <button type="button" class="salary-filter-pill ${reportSalarySubFilter === 'all' ? 'active' : ''}" onclick="setReportSalarySubFilter('all')">
                        All (${combinedSalaries.length})
                    </button>
                    <button type="button" class="salary-filter-pill paid-pill ${reportSalarySubFilter === 'paid' ? 'active' : ''}" onclick="setReportSalarySubFilter('paid')">
                        ✓ Paid (${paidSalaries.length}) • ${formatCurrency(paidSalaryAmt)}
                    </button>
                    <button type="button" class="salary-filter-pill unpaid-pill ${reportSalarySubFilter === 'unpaid' ? 'active' : ''}" onclick="setReportSalarySubFilter('unpaid')">
                        ⏳ Unpaid (${unpaidSalaries.length}) • ${formatCurrency(unpaidSalaryAmt)}
                    </button>
                </div>

                ${periodDrivers.length > 1 ? `
                    <div class="salary-filter-tabs" style="margin-top:-4px;margin-bottom:14px;">
                        <span style="font-size:11px;font-weight:700;color:var(--text-muted);margin-right:4px;">By Driver:</span>
                        <button type="button" class="salary-filter-pill ${reportSalaryDriverFilter === 'all' ? 'active' : ''}" onclick="setReportSalaryDriverFilter('all')">
                            All Drivers
                        </button>
                        ${periodDrivers.map(d => `
                            <button type="button" class="salary-filter-pill ${reportSalaryDriverFilter.toLowerCase() === d.toLowerCase() ? 'active' : ''}" onclick="setReportSalaryDriverFilter('${d.replace(/'/g, "\\'")}')">
                                👤 ${d}
                            </button>
                        `).join('')}
                    </div>
                ` : ''}
            `;

            if (sortedSalary.length === 0) {
                html += `<div class="empty-state" style="padding:20px;text-align:center;color:var(--text-muted);"><p>No ${reportSalarySubFilter} driver salary records matching this filter</p></div>`;
            } else {
                html += sortedSalary.map(item => {
                    const v = getVehicleById(item.vehicleId);
                    const isPaid = (item.status || 'paid') !== 'unpaid';
                    const isDirect = item.isDirect;
                    const clickAction = isDirect ? `openDriverSalaryModal('${item.id}')` : `viewBill('${item.id}')`;
                    const togglePayAction = isDirect 
                        ? `toggleStandaloneSalaryPaidStatus('${item.id}', 'paid', event)` 
                        : `toggleSalaryPaidStatus('${item.id}', 'paid', event)`;
                    const toggleUnpayAction = isDirect 
                        ? `toggleStandaloneSalaryPaidStatus('${item.id}', 'unpaid', event)` 
                        : `toggleSalaryPaidStatus('${item.id}', 'unpaid', event)`;

                    return `
                        <div class="report-txn-item" onclick="${clickAction}" style="cursor:pointer;" title="Click to view/edit salary details">
                            <div class="report-txn-left">
                                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                    <span class="report-txn-main">👤 ${item.driverName}</span>
                                    <span class="badge-tag-salary">${isDirect ? 'Driver Payout' : `Bill ${item.billNumber}`}</span>
                                    ${v ? `<span class="badge-tag-local">${v.name}</span>` : ''}
                                    <span class="${isPaid ? 'badge-salary-paid' : 'badge-salary-unpaid'}">
                                        ${isPaid ? '✓ PAID' : '⏳ UNPAID'}
                                    </span>
                                </div>
                                <span class="report-txn-sub">
                                    ${formatDate(item.date)} | ${v ? v.name + ' (' + v.number + ')' : 'General Fleet'} | 
                                    ${item.notes || 'Driver salary allocation'}
                                </span>
                            </div>
                            <div class="report-txn-right" style="display:flex;flex-direction:column;align-items:flex-end;gap:5px;">
                                <span class="report-txn-amount salary" style="color:#0ea5e9;">${formatCurrency(item.amount)}</span>
                                <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                                    <button type="button" class="btn-toggle-salary-status" style="background:rgba(99,102,241,0.12);color:#6366f1;border-color:rgba(99,102,241,0.3);" onclick="event.stopPropagation(); ${isDirect ? `openDriverSalaryModal('${item.id}')` : `viewBill('${item.id}')`}" title="Edit this salary entry">
                                        ✏️ Edit
                                    </button>
                                    ${!isPaid ? `
                                        <button type="button" class="btn-toggle-salary-status pay" onclick="${togglePayAction}" title="Click to mark this salary as paid">
                                            ✓ Mark Paid
                                        </button>
                                    ` : `
                                        <button type="button" class="btn-toggle-salary-status unpay" onclick="${toggleUnpayAction}" title="Click to revert to unpaid">
                                            ↺ Mark Unpaid
                                        </button>
                                    `}
                                </div>
                            </div>
                        </div>
                    `;
                }).join('');
            }
            salarySec.innerHTML = html;
        }
    }

    if (serviceSec) {
        if (services.length === 0) {
            serviceSec.innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px;">
                    <div style="font-size:12px;color:var(--text-muted);font-weight:600;">
                        <span>Vehicle Service & Maintenance Expenses</span>
                    </div>
                    <button type="button" class="btn-primary-app btn-sm" onclick="openVehicleServiceModal()" style="font-size:11px;padding:5px 12px;">
                        Add Service Expense
                    </button>
                </div>
                <div class="empty-state" style="padding:24px 20px;text-align:center;color:var(--text-muted);">
                    <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" style="margin-bottom:8px;opacity:0.6;"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
                    <p style="margin:0;">No vehicle service or maintenance records found for this period</p>
                </div>`;
        } else {
            const sortedServices = [...services].sort((a, b) => new Date(b.date) - new Date(a.date));
            const totalServiceAmount = sortedServices.reduce((sum, s) => sum + (parseFloat(s.amount) || 0), 0);

            let html = `
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px;">
                    <div style="font-size:12px;color:var(--text-muted);font-weight:600;">
                        <span>Vehicle Service & Maintenance Ledger (${sortedServices.length} records • Total: <strong style="color:var(--orange);">${formatCurrency(totalServiceAmount)}</strong>)</span>
                    </div>
                    <button type="button" class="btn-primary-app btn-sm" onclick="openVehicleServiceModal()" style="font-size:11px;padding:5px 12px;">
                        Add Service Expense
                    </button>
                </div>
            `;

            html += sortedServices.map(s => {
                const v = getVehicleById(s.vehicleId);
                return `
                    <div class="service-card-item">
                        <div class="service-card-left">
                            <div class="service-card-icon">🛠️</div>
                            <div class="service-card-details">
                                <div class="service-card-title">
                                    <span>${s.serviceType || 'General Service'}</span>
                                    <span class="service-tag">${v ? v.number : 'Fleet'}</span>
                                    ${v ? `<span style="font-size:11px;color:var(--text-muted);font-weight:600;">${v.name}</span>` : ''}
                                </div>
                                <div class="service-card-meta">
                                    <span>📅 ${formatDate(s.date)}</span>
                                    ${s.garage ? `<span>🏬 ${s.garage}</span>` : ''}
                                    ${s.odometer ? `<span>📍 ${Number(s.odometer).toLocaleString('en-IN')} km</span>` : ''}
                                    ${s.notes ? `<span>📝 ${s.notes}</span>` : ''}
                                </div>
                            </div>
                        </div>
                        <div class="service-card-right">
                            <div class="service-card-price">${formatCurrency(s.amount)}</div>
                            <div class="service-card-date">${formatDate(s.date)}</div>
                            <div class="service-card-actions" style="margin-top:6px;justify-content:flex-end;">
                                <button type="button" class="btn-secondary-app sm" onclick="openVehicleServiceModal('${s.id}')" style="padding:2px 8px;font-size:11px;" title="Edit Service Record">
                                    ✏️ Edit
                                </button>
                            </div>
                        </div>
                    </div>
                `;
            }).join('');

            serviceSec.innerHTML = html;
        }
    }
}

// Salary filter state & toggle functions
let reportSalarySubFilter = 'all';
let reportSalaryDriverFilter = 'all';

function setReportSalarySubFilter(filter) {
    reportSalarySubFilter = filter;
    renderPeriodTxnList();
}
window.setReportSalarySubFilter = setReportSalarySubFilter;

function setReportSalaryDriverFilter(driver) {
    reportSalaryDriverFilter = driver;
    renderPeriodTxnList();
}
window.setReportSalaryDriverFilter = setReportSalaryDriverFilter;

function toggleSalaryPaidStatus(billId, newStatus, event) {
    if (event) event.stopPropagation();
    const bills = getBills();
    const bill = bills.find(b => b.id === billId);
    if (!bill) return;

    bill.driverSalaryStatus = newStatus;
    saveBills(bills);

    // Sync to Supabase if connected
    if (isSupabaseConnected && supabaseClient) {
        uploadBillToSupabase(bill);
    }

    renderPeriodTxnList();
    renderBills();
    showToast(`Salary for ${bill.driverName || 'driver'} marked as ${newStatus.toUpperCase()}! ✅`, 'success');
}
window.toggleSalaryPaidStatus = toggleSalaryPaidStatus;

function decorateReportSalaryLedger() {
    const salarySec = document.getElementById('reportSalarySection');
    if (!salarySec) return;
    const cards = salarySec.querySelectorAll('[onclick*="openDriverSalaryModal("]');
    if (!cards.length) return;
    const salaries = getDriverSalaries();
    cards.forEach(card => {
        if (card.dataset.waDecorated === '1') return;
        const attr = card.getAttribute('onclick') || '';
        const match = attr.match(/openDriverSalaryModal\(['"]([^'"]+)['"]/);
        if (!match) return;
        const salaryId = match[1];
        const raw = salaries.find(x => String(x.id) === String(salaryId));
        if (!raw) return;
        const enriched = enrichSalaryWithPhoneMeta(raw);
        card.dataset.waDecorated = '1';

        const bar = document.createElement('div');
        bar.className = 'report-salary-wa-bar';
        bar.onclick = (e) => e.stopPropagation();
        bar.innerHTML = `
            <span class="report-salary-wa-info">
                ${enriched.driverPhone ? `<span class="salary-phone-chip">📞 ${escapeWaHtml(enriched.driverPhone)}</span>` : '<span class="salary-phone-missing">No phone saved</span>'}
                ${enriched.whatsappSent ? '<span class="badge-wa-sent">💬 WA Sent</span>' : ''}
            </span>
            <button type="button" class="btn-salary-wa btn-salary-wa-sm" onclick="event.stopPropagation(); sendSalaryWhatsAppById('${escapeWaHtml(enriched.id)}')">
                💬 ${enriched.whatsappSent ? 'Resend WA' : 'Send WhatsApp'}
            </button>
        `;
        card.appendChild(bar);
    });
}
window.decorateReportSalaryLedger = decorateReportSalaryLedger;

if (typeof renderPeriodTxnList === 'function') {
    const _baseRenderPeriodTxnList = renderPeriodTxnList;
    renderPeriodTxnList = function(...args) {
        const res = _baseRenderPeriodTxnList.apply(this, args);
        decorateReportSalaryLedger();
        return res;
    };
}

// ===== EXPORT PERIOD CSV =====
function exportPeriodReportCsv() {
    const dateRange = getReportDateRange(reportState.period);
    const allBills = getBills();
    const allFuel = getFuelLogs();
    const allServices = typeof getVehicleServices === 'function' ? getVehicleServices() : [];
    const allSalaries = getDriverSalaries();
    const vehicles = getVehicles();

    let bills = allBills;
    let fuel = allFuel;
    let services = allServices;
    let salaries = allSalaries;

    if (reportState.period !== 'all_time') {
        bills = allBills.filter(b => {
            const d = (b.date || '').split('T')[0];
            return d >= dateRange.startISO && d <= dateRange.endISO;
        });
        fuel = allFuel.filter(f => {
            const d = (f.date || '').split('T')[0];
            return d >= dateRange.startISO && d <= dateRange.endISO;
        });
        services = allServices.filter(s => {
            const d = (s.date || '').split('T')[0];
            return d >= dateRange.startISO && d <= dateRange.endISO;
        });
        salaries = allSalaries.filter(s => {
            const d = (s.date || '').split('T')[0];
            return d >= dateRange.startISO && d <= dateRange.endISO;
        });
    }

    if (reportState.vehicleId !== 'all') {
        bills = bills.filter(b => isVehicleMatch(b.vehicleId, reportState.vehicleId));
        fuel = fuel.filter(f => isVehicleMatch(f.vehicleId, reportState.vehicleId));
        services = services.filter(s => isVehicleMatch(s.vehicleId, reportState.vehicleId));
        salaries = salaries.filter(s => !s.vehicleId || isVehicleMatch(s.vehicleId, reportState.vehicleId));
    }

    const stdBills = bills.filter(b => !b.isLocalIncome && b.tripType !== 'local');
    const localBills = bills.filter(b => b.isLocalIncome === true || b.tripType === 'local');
    const totalRev = bills.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
    const localRev = localBills.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
    const totalFuel = fuel.reduce((s, f) => s + (parseFloat(f.totalAmount) || 0), 0);
    const totalService = services.reduce((s, x) => s + (parseFloat(x.amount) || 0), 0);

    const salaryBills = bills.filter(b => b.addToDriverSalary === true);
    const legacySalaryTotal = salaryBills.reduce((s, b) => {
        const amt = parseFloat(b.driverSalaryAmount);
        return s + (!isNaN(amt) && amt > 0 ? amt : (parseFloat(b.grandTotal) || 0));
    }, 0);
    const directSalaryTotal = salaries.reduce((s, item) => s + (parseFloat(item.amount) || 0), 0);
    const totalDriverSalary = legacySalaryTotal + directSalaryTotal;

    const totalExpenses = totalFuel + totalDriverSalary + totalService;
    const netProfit = totalRev - totalExpenses;

    let csv = `Sri Moorthy Transport - Fleet Financial Statement\n`;
    csv += `Period,${dateRange.label}\n`;
    csv += `Scope,${reportState.vehicleId === 'all' ? 'All Fleet Vehicles' : reportState.vehicleId}\n`;
    csv += `Generated On,${new Date().toLocaleString('en-IN')}\n\n`;

    csv += `EXECUTIVE SUMMARY\n`;
    csv += `Gross Revenue,Local Trip Income,Fuel Expense,Service Expense,Driver Salary Expense,Total Operating Expense,Net Profit,Profit Margin,Total Invoices,Local Invoices,Total Fuel Logs,Total Service Records,Total Driver Salaries\n`;
    csv += `${totalRev},${localRev},${totalFuel},${totalService},${totalDriverSalary},${totalExpenses},${netProfit},${totalRev > 0 ? ((netProfit / totalRev) * 100).toFixed(1) + '%' : '0%'},${bills.length},${localBills.length},${fuel.length},${services.length},${salaries.length + salaryBills.length}\n\n`;

    csv += `VEHICLE PERFORMANCE SUMMARY\n`;
    csv += `Vehicle Name,Vehicle Number,Total Trips,Local Trips,Gross Revenue,Local Revenue,Fuel Litres,Fuel Expense,Service Expense,Driver Salary,Total Expenses,Net Profit,Margin %\n`;
    
    let targetVehicles = vehicles;
    if (reportState.vehicleId !== 'all') {
        targetVehicles = vehicles.filter(v => isItemForVehicle(reportState.vehicleId, v) || isVehicleMatch(v.id, reportState.vehicleId));
        if (targetVehicles.length === 0) targetVehicles = vehicles;
    }

    targetVehicles.forEach(v => {
        const vBills = bills.filter(b => isItemForVehicle(b.vehicleId, v));
        const vFuel = fuel.filter(f => isItemForVehicle(f.vehicleId, v));
        const vServices = services.filter(s => isItemForVehicle(s.vehicleId, v));
        const vSalaries = salaries.filter(s => isItemForVehicle(s.vehicleId, v));
        const vLocal = vBills.filter(b => b.isLocalIncome === true || b.tripType === 'local');
        const rev = vBills.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
        const locRev = vLocal.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
        const fCost = vFuel.reduce((s, f) => s + (parseFloat(f.totalAmount) || 0), 0);
        const ltrs = vFuel.reduce((s, f) => s + (parseFloat(f.litres) || 0), 0);
        const servCost = vServices.reduce((s, x) => s + (parseFloat(x.amount) || 0), 0);
        const legSal = vBills.reduce((s, b) => {
            if (b.addToDriverSalary) {
                const amt = parseFloat(b.driverSalaryAmount);
                return s + (!isNaN(amt) && amt > 0 ? amt : (parseFloat(b.grandTotal) || 0));
            }
            return s;
        }, 0);
        const dirSal = vSalaries.reduce((sum, s) => sum + (parseFloat(s.amount) || 0), 0);
        const dSal = legSal + dirSal;
        const exp = fCost + servCost + dSal;
        const prof = rev - exp;
        const marg = rev > 0 ? ((prof / rev) * 100).toFixed(1) + '%' : '0%';
        csv += `"${v.name}","${v.number}",${vBills.length},${vLocal.length},${rev},${locRev},${ltrs},${fCost},${servCost},${dSal},${exp},${prof},${marg}\n`;
    });

    csv += `\nDETAILED INVOICES & BILLS\n`;
    csv += `Bill No,Date,Vehicle,Customer,Route,Trip Classification,Driver Salary Allocated,Driver Name,Driver Salary Amount,Driver Salary Status,Subtotal,GST,Grand Total,Paid,Balance,Status\n`;
    bills.forEach(b => {
        const v = getVehicleById(b.vehicleId);
        const isLoc = Boolean(b.isLocalIncome || b.tripType === 'local');
        const tripCls = isLoc ? 'Local Income Trip' : 'Standard Outstation Trip';
        const hasSal = Boolean(b.addToDriverSalary);
        const salAmt = parseFloat(b.driverSalaryAmount) || parseFloat(b.grandTotal) || 0;
        const salStatus = b.driverSalaryStatus || 'paid';
        const custDisplay = isLoc ? 'Local Run (Direct)' : (b.customerName || '');
        csv += `"${b.billNumber}","${b.date}","${v ? v.number : '-'}","${custDisplay}","${b.fromLocation || ''} -> ${b.toLocation || ''}","${tripCls}","${hasSal ? 'Yes' : 'No'}","${b.driverName || ''}",${hasSal ? salAmt : 0},"${hasSal ? salStatus : '-'}","${b.subtotal || 0}",${b.gst || 0},${b.grandTotal || 0},${b.amountPaid || 0},${b.balance || 0},"${b.paymentStatus || ''}"\n`;
    });

    csv += `\nDETAILED FUEL EXPENSES\n`;
    csv += `Date,Vehicle,Station,Litres,Rate,Total Cost,Odometer,Driver\n`;
    fuel.forEach(f => {
        const v = getVehicleById(f.vehicleId);
        csv += `"${f.date}","${v ? v.number : '-'}","${f.station || ''}",${f.litres || 0},${f.rate || 0},${f.totalAmount || 0},"${f.odometer || ''}","${f.driver || ''}"\n`;
    });

    csv += `\nDETAILED VEHICLE SERVICE & MAINTENANCE EXPENSES\n`;
    csv += `Date,Vehicle,Service Type,Garage / Vendor,Price (Amount),Odometer,Notes\n`;
    services.forEach(s => {
        const v = getVehicleById(s.vehicleId);
        csv += `"${s.date}","${v ? v.number : '-'}","${s.serviceType || 'General Service'}","${s.garage || ''}",${s.amount || 0},"${s.odometer || ''}","${(s.notes || '').replace(/"/g, '""')}"\n`;
    });

    csv += `\nDETAILED DRIVER SALARY PAYOUTS\n`;
    csv += `Date,Type,Driver Name,Vehicle,Amount,Status,Notes\n`;
    salaries.forEach(s => {
        const v = getVehicleById(s.vehicleId);
        csv += `"${s.date}","Direct Payout","${s.driverName || 'Driver'}","${v ? v.number : 'General Fleet'}",${s.amount || 0},"${(s.status || 'paid').toUpperCase()}","${(s.notes || '').replace(/"/g, '""')}"\n`;
    });
    salaryBills.forEach(b => {
        const v = getVehicleById(b.vehicleId);
        const salAmt = parseFloat(b.driverSalaryAmount) || parseFloat(b.grandTotal) || 0;
        csv += `"${b.date}","Bill-Linked (${b.billNumber})","${b.driverName || 'Driver'}","${v ? v.number : 'General Fleet'}",${salAmt},"${(b.driverSalaryStatus || 'paid').toUpperCase()}","${(b.notes || '').replace(/"/g, '""')}"\n`;
    });

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SriMoorthy_Report_${reportState.period}_${dateRange.startISO}_${dateRange.endISO}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Weekly/Monthly CSV report downloaded! 📊', 'success');
}

// ===== PRINT FORMAL REPORT STATEMENT =====
function printReportStatement() {
    const dateRange = getReportDateRange(reportState.period);
    const allBills = getBills();
    const allFuel = getFuelLogs();
    const allServices = typeof getVehicleServices === 'function' ? getVehicleServices() : [];
    const allSalaries = getDriverSalaries();
    const vehicles = getVehicles();

    let bills = allBills;
    let fuel = allFuel;
    let services = allServices;
    let salaries = allSalaries;

    if (reportState.period !== 'all_time') {
        bills = allBills.filter(b => {
            const d = (b.date || '').split('T')[0];
            return d >= dateRange.startISO && d <= dateRange.endISO;
        });
        fuel = allFuel.filter(f => {
            const d = (f.date || '').split('T')[0];
            return d >= dateRange.startISO && d <= dateRange.endISO;
        });
        services = allServices.filter(s => {
            const d = (s.date || '').split('T')[0];
            return d >= dateRange.startISO && d <= dateRange.endISO;
        });
        salaries = allSalaries.filter(s => {
            const d = (s.date || '').split('T')[0];
            return d >= dateRange.startISO && d <= dateRange.endISO;
        });
    }

    if (reportState.vehicleId !== 'all') {
        bills = bills.filter(b => isVehicleMatch(b.vehicleId, reportState.vehicleId));
        fuel = fuel.filter(f => isVehicleMatch(f.vehicleId, reportState.vehicleId));
        services = services.filter(s => isVehicleMatch(s.vehicleId, reportState.vehicleId));
        salaries = salaries.filter(s => !s.vehicleId || isVehicleMatch(s.vehicleId, reportState.vehicleId));
    }

    const stdBills = bills.filter(b => !b.isLocalIncome && b.tripType !== 'local');
    const localBills = bills.filter(b => b.isLocalIncome === true || b.tripType === 'local');
    const totalRev = bills.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
    const localRev = localBills.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
    const totalFuel = fuel.reduce((s, f) => s + (parseFloat(f.totalAmount) || 0), 0);
    const totalLitres = fuel.reduce((s, f) => s + (parseFloat(f.litres) || 0), 0);
    const totalService = services.reduce((s, x) => s + (parseFloat(x.amount) || 0), 0);

    const salaryBills = bills.filter(b => b.addToDriverSalary === true);
    const legacySalaryTotal = salaryBills.reduce((s, b) => {
        const amt = parseFloat(b.driverSalaryAmount);
        return s + (!isNaN(amt) && amt > 0 ? amt : (parseFloat(b.grandTotal) || 0));
    }, 0);
    const directSalaryTotal = salaries.reduce((s, item) => s + (parseFloat(item.amount) || 0), 0);
    const totalDriverSalary = legacySalaryTotal + directSalaryTotal;

    const totalExpenses = totalFuel + totalDriverSalary + totalService;
    const netProfit = totalRev - totalExpenses;
    const margin = totalRev > 0 ? ((netProfit / totalRev) * 100).toFixed(1) + '%' : '0%';

    let targetVehicles = vehicles;
    const isSingleVehicle = reportState.vehicleId && reportState.vehicleId !== 'all';
    if (isSingleVehicle) {
        targetVehicles = vehicles.filter(v => isItemForVehicle(reportState.vehicleId, v) || isVehicleMatch(v.id, reportState.vehicleId));
        if (targetVehicles.length === 0) targetVehicles = vehicles;
    }

    const pWin = window.open('', '_blank');
    pWin.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
        <title>Sri Moorthy Transport - Statement (${dateRange.label})</title>
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Outfit:wght@600;700;800&display=swap" rel="stylesheet">
        <style>
            * { margin:0; padding:0; box-sizing:border-box; }
            body { font-family:'Inter', sans-serif; padding:30px; color:#1e293b; max-width:960px; margin:0 auto; font-size:13px; line-height:1.5; }
            .header { display:flex; justify-content:space-between; align-items:center; border-bottom:3px solid #EF5226; padding-bottom:16px; margin-bottom:20px; }
            .brand h1 { font-family:'Outfit', sans-serif; font-size:24px; color:#0f172a; }
            .brand h1 span { color:#EF5226; }
            .brand p { font-size:11px; color:#64748b; }
            .meta { text-align:right; font-size:12px; color:#475569; }
            .meta strong { color:#0f172a; }
            .period-badge { display:inline-block; background:#fff1ee; color:#EF5226; font-weight:700; padding:4px 10px; border-radius:6px; margin-top:4px; font-size:12px; }
            .kpi-grid { display:grid; grid-template-columns:repeat(6, 1fr); gap:8px; margin:20px 0; }
            .kpi-card { background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 10px; }
            .kpi-title { font-size:10px; text-transform:uppercase; color:#64748b; font-weight:700; }
            .kpi-val { font-family:'Outfit', sans-serif; font-size:16px; font-weight:800; color:#0f172a; margin-top:4px; }
            .kpi-val.green { color:#16a34a; }
            .kpi-val.red { color:#dc2626; }
            .kpi-val.orange { color:#d97706; }
            .kpi-val.teal { color:#0ea5e9; }
            .kpi-sub { font-size:10px; color:#64748b; margin-top:2px; }
            h3 { font-family:'Outfit', sans-serif; font-size:15px; margin:22px 0 10px 0; color:#0f172a; border-bottom:1.5px solid #cbd5e1; padding-bottom:4px; }
            table { width:100%; border-collapse:collapse; margin-bottom:16px; font-size:12px; }
            th { background:#f1f5f9; padding:8px 8px; text-align:left; font-size:11px; text-transform:uppercase; color:#475569; border:1px solid #cbd5e1; white-space:nowrap; }
            td { padding:7px 8px; border:1px solid #e2e8f0; }
            tr:nth-child(even) { background:#f8fafc; }
            .total-row { font-weight:800; background:#e2e8f0 !important; }
            .footer-sign { display:flex; justify-content:space-between; margin-top:40px; padding-top:20px; border-top:1px dashed #cbd5e1; }
            .sign-box { text-align:center; min-width:180px; }
            .sign-line { border-top:1px solid #475569; margin-top:40px; padding-top:6px; font-weight:600; font-size:11px; }
            .badge-local { background:rgba(245, 158, 11, 0.15); color:#d97706; padding:2px 6px; border-radius:4px; font-size:10px; font-weight:700; }
            .badge-salary { background:rgba(14, 165, 233, 0.15); color:#0284c7; padding:2px 6px; border-radius:4px; font-size:10px; font-weight:700; }
            .badge-service { background:rgba(239, 82, 38, 0.12); color:#c2410c; padding:2px 6px; border-radius:4px; font-size:10px; font-weight:700; }
            @media print { body { padding:10px; } button { display:none; } }
        </style>
    </head>
    <body>
        <div class="header">
            <div class="brand">
                <h1>SriMoorthy <span>FLEET</span></h1>
                <p>Heavy Transport, Logistics & Vehicle Fleet Operations</p>
                <div class="period-badge">📅 ${dateRange.label}</div>
            </div>
            <div class="meta">
                <p><strong>MANAGEMENT P&L STATEMENT</strong></p>
                <p>Generated: ${new Date().toLocaleDateString('en-IN')}</p>
                <p>Scope: ${reportState.vehicleId === 'all' ? 'Entire Fleet' : reportState.vehicleId}</p>
            </div>
        </div>

        <div class="kpi-grid">
            <div class="kpi-card">
                <div class="kpi-title">Gross Revenue</div>
                <div class="kpi-val green">${formatCurrency(totalRev)}</div>
                <div class="kpi-sub">Local: ${formatCurrency(localRev)}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-title">Fuel Cost</div>
                <div class="kpi-val red">${formatCurrency(totalFuel)}</div>
                <div class="kpi-sub">${totalLitres.toFixed(1)} L used</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-title">Service & Repairs</div>
                <div class="kpi-val orange">${formatCurrency(totalService)}</div>
                <div class="kpi-sub">${services.length} services</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-title">Driver Salary</div>
                <div class="kpi-val teal">${formatCurrency(totalDriverSalary)}</div>
                <div class="kpi-sub">${salaries.length + salaryBills.length} disbursements</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-title">Net Profit/Loss</div>
                <div class="kpi-val ${netProfit >= 0 ? 'green' : 'red'}">${formatCurrency(netProfit)}</div>
                <div class="kpi-sub">${netProfit >= 0 ? 'Profit' : 'Loss'}</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-title">Margin %</div>
                <div class="kpi-val">${margin}</div>
                <div class="kpi-sub">Rev - Exp</div>
            </div>
        </div>

        <h3>Vehicle Profit & Loss Summary</h3>
        <table>
            <thead>
                <tr>
                    <th>Vehicle</th>
                    <th style="text-align:center;">Trips (Std/Local)</th>
                    <th>Gross Revenue</th>
                    <th>Fuel Cost</th>
                    <th>Driver Salary</th>
                    <th>Service Expense</th>
                    <th>Total Expenses</th>
                    <th>Net Profit / Loss</th>
                    <th>Margin</th>
                </tr>
            </thead>
            <tbody>
                ${targetVehicles.map(v => {
                    const vBills = bills.filter(b => isItemForVehicle(b.vehicleId, v));
                    const vFuel = fuel.filter(f => isItemForVehicle(f.vehicleId, v));
                    const vServices = services.filter(s => isItemForVehicle(s.vehicleId, v));
                    const vSalaries = salaries.filter(s => isItemForVehicle(s.vehicleId, v));
                    const vStd = vBills.filter(b => !b.isLocalIncome && b.tripType !== 'local');
                    const vLocal = vBills.filter(b => b.isLocalIncome === true || b.tripType === 'local');
                    const rev = vBills.reduce((s, b) => s + (parseFloat(b.grandTotal) || 0), 0);
                    const fCost = vFuel.reduce((s, f) => s + (parseFloat(f.totalAmount) || 0), 0);
                    const servCost = vServices.reduce((s, x) => s + (parseFloat(x.amount) || 0), 0);
                    const legSal = vBills.reduce((s, b) => {
                        if (b.addToDriverSalary) {
                            const amt = parseFloat(b.driverSalaryAmount);
                            return s + (!isNaN(amt) && amt > 0 ? amt : (parseFloat(b.grandTotal) || 0));
                        }
                        return s;
                    }, 0);
                    const dirSal = vSalaries.reduce((sum, s) => sum + (parseFloat(s.amount) || 0), 0);
                    const dSal = legSal + dirSal;
                    const exp = fCost + servCost + dSal;
                    const prof = rev - exp;
                    const marg = rev > 0 ? ((prof / rev) * 100).toFixed(1) + '%' : '0%';
                    return `<tr>
                        <td><strong>${v.name}</strong> (${v.number})</td>
                        <td style="text-align:center;">${vBills.length} <span style="color:#64748b;font-size:10px;">(${vStd.length}/${vLocal.length}L)</span></td>
                        <td style="color:#16a34a;font-weight:600;">${formatCurrency(rev)}</td>
                        <td style="color:#dc2626;">${formatCurrency(fCost)}</td>
                        <td style="color:#0284c7;">${dSal > 0 ? formatCurrency(dSal) : '—'}</td>
                        <td style="color:#d97706;font-weight:600;">${servCost > 0 ? formatCurrency(servCost) : '—'}</td>
                        <td style="color:#475569;font-weight:600;">${formatCurrency(exp)}</td>
                        <td style="font-weight:700;color:${prof >= 0 ? '#16a34a' : '#dc2626'}">${formatCurrency(prof)}</td>
                        <td>${marg}</td>
                    </tr>`;
                }).join('')}
                <tr class="total-row">
                    <td>${isSingleVehicle ? `SUBTOTAL (${targetVehicles[0]?.name || ''} ${targetVehicles[0]?.number || ''})` : 'TOTAL FLEET'}</td>
                    <td style="text-align:center;">${bills.length} (${stdBills.length}/${localBills.length}L)</td>
                    <td style="color:#16a34a;">${formatCurrency(totalRev)}</td>
                    <td style="color:#dc2626;">${formatCurrency(totalFuel)}</td>
                    <td style="color:#0284c7;">${formatCurrency(totalDriverSalary)}</td>
                    <td style="color:#d97706;font-weight:700;">${formatCurrency(totalService)}</td>
                    <td style="color:#475569;">${formatCurrency(totalExpenses)}</td>
                    <td style="color:${netProfit >= 0 ? '#16a34a' : '#dc2626'}">${formatCurrency(netProfit)}</td>
                    <td>${margin}</td>
                </tr>
            </tbody>
        </table>

        <h3>Invoices Issued in Period (${bills.length})</h3>
        <table>
            <thead>
                <tr>
                    <th>Bill No</th>
                    <th>Date</th>
                    <th>Vehicle</th>
                    <th>Customer</th>
                    <th>Route</th>
                    <th>Trip Type</th>
                    <th>Driver Salary</th>
                    <th style="text-align:right;">Amount</th>
                </tr>
            </thead>
            <tbody>
                ${bills.length === 0 ? '<tr><td colspan="8" style="text-align:center;">No bills in this period</td></tr>' : bills.map(b => {
                    const v = getVehicleById(b.vehicleId);
                    const isLoc = Boolean(b.isLocalIncome || b.tripType === 'local');
                    const hasSal = Boolean(b.addToDriverSalary);
                    const salAmt = parseFloat(b.driverSalaryAmount) || parseFloat(b.grandTotal) || 0;
                    return `<tr>
                        <td><strong>${b.billNumber}</strong></td>
                        <td>${b.date}</td>
                        <td>${v ? v.number : '-'}</td>
                        <td>${isLoc ? '⚡ Local Income Run' : (b.customerName || '-')}</td>
                        <td>${b.fromLocation || ''} → ${b.toLocation || ''}</td>
                        <td>${isLoc ? '<span class="badge-local">⚡ Local</span>' : 'Standard'}</td>
                        <td>${hasSal ? `<span class="badge-salary">${formatCurrency(salAmt)} (${b.driverName || 'Driver'}) [${(b.driverSalaryStatus || 'paid').toUpperCase()}]</span>` : '—'}</td>
                        <td style="text-align:right;font-weight:700;">${formatCurrency(b.grandTotal)}</td>
                    </tr>`;
                }).join('')}
            </tbody>
        </table>

        <h3>Fuel Refills Recorded (${fuel.length})</h3>
        <table>
            <thead>
                <tr><th>Date</th><th>Vehicle</th><th>Station</th><th>Driver</th><th>Litres</th><th>Rate</th><th style="text-align:right;">Total Cost</th></tr>
            </thead>
            <tbody>
                ${fuel.length === 0 ? '<tr><td colspan="7" style="text-align:center;">No fuel entries in this period</td></tr>' : fuel.map(f => {
                    const v = getVehicleById(f.vehicleId);
                    return `<tr>
                        <td>${f.date}</td>
                        <td>${v ? v.number : '-'}</td>
                        <td>${f.station || 'Fuel Station'}</td>
                        <td>${f.driver || '—'}</td>
                        <td>${parseFloat(f.litres).toFixed(1)} L</td>
                        <td>${formatCurrency(f.rate)}</td>
                        <td style="text-align:right;font-weight:700;color:#dc2626;">${formatCurrency(f.totalAmount)}</td>
                    </tr>`;
                }).join('')}
            </tbody>
        </table>

        <h3>Vehicle Service & Maintenance Records (${services.length})</h3>
        <table>
            <thead>
                <tr><th>Date</th><th>Vehicle</th><th>Service Type</th><th>Garage / Vendor</th><th>Odometer</th><th>Notes</th><th style="text-align:right;">Price</th></tr>
            </thead>
            <tbody>
                ${services.length === 0 ? '<tr><td colspan="7" style="text-align:center;">No service records in this period</td></tr>' : services.map(s => {
                    const v = getVehicleById(s.vehicleId);
                    return `<tr>
                        <td>${s.date}</td>
                        <td>${v ? v.number : '-'}</td>
                        <td><span class="badge-service">${s.serviceType || 'General Service'}</span></td>
                        <td>${s.garage || '—'}</td>
                        <td>${s.odometer ? `${s.odometer} km` : '—'}</td>
                        <td>${s.notes || '—'}</td>
                        <td style="text-align:right;font-weight:700;color:#d97706;">${formatCurrency(s.amount)}</td>
                    </tr>`;
                }).join('')}
            </tbody>
        </table>

        <h3>Driver Salary Ledger (${salaries.length + salaryBills.length})</h3>
        <table>
            <thead>
                <tr><th>Date</th><th>Type</th><th>Driver</th><th>Vehicle</th><th>Status</th><th>Notes</th><th style="text-align:right;">Amount</th></tr>
            </thead>
            <tbody>
                ${(salaries.length + salaryBills.length) === 0 ? '<tr><td colspan="7" style="text-align:center;">No driver salary records in this period</td></tr>' : [
                    ...salaries.map(s => {
                        const v = getVehicleById(s.vehicleId);
                        return `<tr>
                            <td>${s.date}</td>
                            <td><span class="badge-salary">Direct Payout</span></td>
                            <td><strong>${s.driverName || 'Driver'}</strong></td>
                            <td>${v ? v.number : 'General Fleet'}</td>
                            <td>${(s.status || 'paid').toUpperCase()}</td>
                            <td>${s.notes || '—'}</td>
                            <td style="text-align:right;font-weight:700;color:#0284c7;">${formatCurrency(s.amount)}</td>
                        </tr>`;
                    }),
                    ...salaryBills.map(b => {
                        const v = getVehicleById(b.vehicleId);
                        const salAmt = parseFloat(b.driverSalaryAmount) || parseFloat(b.grandTotal) || 0;
                        return `<tr>
                            <td>${b.date}</td>
                            <td><span class="badge-salary">Bill ${b.billNumber}</span></td>
                            <td><strong>${b.driverName || 'Driver'}</strong></td>
                            <td>${v ? v.number : 'General Fleet'}</td>
                            <td>${(b.driverSalaryStatus || 'paid').toUpperCase()}</td>
                            <td>${b.notes || 'Trip Salary'}</td>
                            <td style="text-align:right;font-weight:700;color:#0284c7;">${formatCurrency(salAmt)}</td>
                        </tr>`;
                    })
                ].join('')}
            </tbody>
        </table>

        <div class="footer-sign">
            <div class="sign-box">
                <div class="sign-line">Prepared By (Accounts)</div>
            </div>
            <div class="sign-box">
                <div class="sign-line">Authorized Signatory (Sri Moorthy Transport)</div>
            </div>
        </div>
    </body>
    </html>
    `);
    pWin.document.close();
    setTimeout(() => {
        pWin.print();
    }, 400);
}

// Window exports for reports & analytics
window.setReportPeriod = setReportPeriod;
window.setMonthGranularity = setMonthGranularity;
window.onReportVehicleChange = onReportVehicleChange;
window.applyCustomReportDates = applyCustomReportDates;
window.switchReportTxnTab = switchReportTxnTab;
window.renderReports = renderReports;
window.exportPeriodReportCsv = exportPeriodReportCsv;
window.printReportStatement = printReportStatement;
window.getVehicleById = getVehicleById;
window.isVehicleMatch = isVehicleMatch;
window.isItemForVehicle = isItemForVehicle;

// ===== EXPORT DATA =====
function exportAllData() {
    const data = {
        exportDate: new Date().toISOString(),
        company: 'Sri Moorthy Transport',
        vehicles: getVehicles(),
        bills: getBills(),
        fuelLogs: getFuelLogs(),
        vehicleServices: getVehicleServices(),
        driverSalaries: getDriverSalaries()
    };

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SriMoorthy_Data_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Data exported successfully! 📁', 'success');
}

// ===== TOAST NOTIFICATIONS =====
function showToast(message, type = 'info', durationMs = 3000, actionHtml = '') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}` + (actionHtml ? ' toast-with-actions' : '');

    const icons = {
        success: '✅',
        error: '❌',
        info: 'ℹ️',
        warning: '⚠️'
    };

    toast.innerHTML = `<div class="toast-main-row"><span>${icons[type] || 'ℹ️'}</span> <span class="toast-msg-text">${message}</span></div>${actionHtml ? `<div class="toast-actions">${actionHtml}</div>` : ''}`;
    container.appendChild(toast);

    const waitMs = Math.max(2000, parseInt(durationMs, 10) || 3000);
    setTimeout(() => {
        toast.classList.add('hide');
        setTimeout(() => toast.remove(), 300);
    }, waitMs);
}

// ===== SERVICE WORKER REGISTRATION =====
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
            .then(reg => {
                console.log('SW registered');
                if (typeof reg.update === 'function') reg.update().catch(() => {});
            })
            .catch(() => console.log('SW registration failed'));
    });
}

// ===== CLOSE PANELS ON OUTSIDE CLICK =====
document.addEventListener('click', (e) => {
    const notifPanel = document.getElementById('notifPanel');
    const notifBtn = document.getElementById('notifBtn');
    if (notifPanel.classList.contains('show') &&
        !notifPanel.contains(e.target) &&
        !notifBtn.contains(e.target)) {
        notifPanel.classList.remove('show');
    }
});

// ===== KEYBOARD SHORTCUTS =====
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        closeBillModal();
        closeFuelModal();
        closeBillView();
        closeQuickAdd();
        closeSidebar();
        closeSupabaseModal();
        closeAdminVehicleModal();
        closeAdminDriverModal();
        closeWhatsAppConfigModal();
        if (typeof closeManualBookingModal === 'function') closeManualBookingModal();
    }
});

// ==========================================
// SUPABASE BACKEND INTEGRATION METHODS
// ==========================================

function mapVehicleFromSupabase(row) {
    return {
        id: row.id,
        uuid: row.id,
        name: row.name,
        number: row.number,
        type: row.type,
        status: row.status || 'active',
        color: row.color || '#EF5226'
    };
}

function mapBillToSupabase(b) {
    const vUUID = getVehicleUUID(b.vehicleId);
    return {
        id: isValidUUID(b.id) ? b.id : generateUUID(),
        bill_number: b.billNumber,
        date: b.date,
        vehicle_id: vUUID,
        customer_name: b.customerName,
        customer_phone: b.customerPhone || null,
        from_location: b.fromLocation,
        to_location: b.toLocation,
        goods_desc: b.goodsDesc || null,
        line_items: b.lineItems || [],
        subtotal: parseFloat(b.subtotal) || 0,
        gst_percent: parseFloat(b.gstPercent) || 0,
        gst: parseFloat(b.gst) || 0,
        grand_total: parseFloat(b.grandTotal) || 0,
        amount_paid: parseFloat(b.amountPaid) || 0,
        balance: parseFloat(b.balance) || 0,
        payment_status: b.paymentStatus || 'unpaid',
        is_local_income: Boolean(b.isLocalIncome || b.tripType === 'local'),
        add_to_driver_salary: Boolean(b.addToDriverSalary),
        driver_name: b.driverName || null,
        driver_salary_amount: parseFloat(b.driverSalaryAmount) || 0,
        driver_salary_status: b.driverSalaryStatus || 'paid',
        notes: b.notes || null,
        created_at: b.createdAt || new Date().toISOString(),
        updated_at: new Date().toISOString()
    };
}

function mapBillFromSupabase(row) {
    return {
        id: row.id,
        billNumber: row.bill_number,
        date: row.date,
        vehicleId: row.vehicle_id,
        customerName: row.customer_name,
        customerPhone: row.customer_phone || '',
        fromLocation: row.from_location,
        toLocation: row.to_location,
        goodsDesc: row.goods_desc || '',
        lineItems: row.line_items || [],
        subtotal: parseFloat(row.subtotal) || 0,
        gstPercent: parseFloat(row.gst_percent) || 0,
        gst: parseFloat(row.gst) || 0,
        grandTotal: parseFloat(row.grand_total) || 0,
        amountPaid: parseFloat(row.amount_paid) || 0,
        balance: parseFloat(row.balance) || 0,
        paymentStatus: row.payment_status || 'unpaid',
        isLocalIncome: Boolean(row.is_local_income),
        addToDriverSalary: Boolean(row.add_to_driver_salary),
        driverName: row.driver_name || '',
        driverSalaryAmount: parseFloat(row.driver_salary_amount) || 0,
        driverSalaryStatus: row.driver_salary_status || 'paid',
        notes: row.notes || '',
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        _fromCloud: true
    };
}

function mapFuelToSupabase(f) {
    const vUUID = getVehicleUUID(f.vehicleId);
    return {
        id: isValidUUID(f.id) ? f.id : generateUUID(),
        date: f.date,
        vehicle_id: vUUID,
        station: f.station || null,
        fuel_type: f.fuelType || 'diesel',
        litres: parseFloat(f.litres) || 0,
        rate: parseFloat(f.rate) || 0,
        total_amount: parseFloat(f.totalAmount) || 0,
        odometer: f.odometer ? parseFloat(f.odometer) : null,
        driver: f.driver || null,
        notes: f.notes || null,
        created_at: f.createdAt || new Date().toISOString(),
        updated_at: new Date().toISOString()
    };
}

function mapFuelFromSupabase(row) {
    return {
        id: row.id,
        date: row.date,
        vehicleId: row.vehicle_id,
        station: row.station || '',
        fuelType: row.fuel_type || 'diesel',
        litres: parseFloat(row.litres) || 0,
        rate: parseFloat(row.rate) || 0,
        totalAmount: parseFloat(row.total_amount) || 0,
        odometer: row.odometer,
        driver: row.driver || '',
        notes: row.notes || '',
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        _fromCloud: true
    };
}

function getSupabaseActiveCredentials() {
    const url = (getStore(STORAGE_KEYS.supabaseUrl) || DEFAULT_SUPABASE_URL).trim().replace(/\/+$/, '');
    const key = (getStore(STORAGE_KEYS.supabaseKey) || DEFAULT_SUPABASE_KEY).trim();
    return { url, key };
}

async function waitForSupabaseSDK(timeoutMs = 2500) {
    if (window.supabase && typeof window.supabase.createClient === 'function') return true;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 100));
        if (window.supabase && typeof window.supabase.createClient === 'function') return true;
    }
    return false;
}

async function fetchWithTimeout(resource, options = {}, timeoutMs = 12000) {
    if (typeof AbortController === 'undefined') {
        return fetch(resource, options);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(resource, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function supabaseRestSelect(url, key, table, query = 'select=*') {
    try {
        const res = await fetchWithTimeout(`${url}/rest/v1/${table}?${query}`, {
            headers: {
                'apikey': key,
                'Authorization': `Bearer ${key}`,
                'Accept': 'application/json'
            }
        }, 12000);
        if (!res.ok) {
            const msg = await res.text().catch(() => res.statusText);
            return { data: null, error: { message: msg || `HTTP ${res.status}`, status: res.status } };
        }
        const data = await res.json();
        return { data: Array.isArray(data) ? data : [], error: null };
    } catch (netErr) {
        return { data: null, error: { message: netErr?.message || 'Network request failed', isNetworkError: true } };
    }
}

async function supabaseRestUpsert(url, key, table, rows, onConflict = '') {
    try {
        const conflictQs = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : '';
        const res = await fetchWithTimeout(`${url}/rest/v1/${table}${conflictQs}`, {
            method: 'POST',
            headers: {
                'apikey': key,
                'Authorization': `Bearer ${key}`,
                'Content-Type': 'application/json',
                'Prefer': 'resolution=merge-duplicates,return=minimal'
            },
            body: JSON.stringify(rows)
        }, 12000);
        if (!res.ok) {
            const msg = await res.text().catch(() => res.statusText);
            return { error: { message: msg || `HTTP ${res.status}`, status: res.status } };
        }
        return { error: null };
    } catch (netErr) {
        return { error: { message: netErr?.message || 'Network request failed', isNetworkError: true } };
    }
}

async function supabaseRestDelete(url, key, table, id) {
    try {
        const res = await fetchWithTimeout(`${url}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: {
                'apikey': key,
                'Authorization': `Bearer ${key}`
            }
        }, 12000);
        if (!res.ok) {
            const msg = await res.text().catch(() => res.statusText);
            return { error: { message: msg || `HTTP ${res.status}`, status: res.status } };
        }
        return { error: null };
    } catch (netErr) {
        return { error: { message: netErr?.message || 'Network request failed', isNetworkError: true } };
    }
}

async function supabaseSelectTable(table, limit = 0) {
    const { url, key } = getSupabaseActiveCredentials();
    if (supabaseClient) {
        try {
            let req = supabaseClient.from(table).select('*');
            if (limit > 0) req = req.limit(limit);
            const { data, error } = await req;
            if (!error) return { data: data || [], error: null };
            console.warn(`Supabase SDK select notice (${table}), trying REST:`, error);
        } catch (err) {
            console.warn(`Supabase SDK select exception (${table}), trying REST:`, err);
        }
    }
    const qs = limit > 0 ? `select=*&limit=${limit}` : 'select=*';
    return supabaseRestSelect(url, key, table, qs);
}

async function supabaseUpsertTable(table, rows, onConflict = '') {
    if (!rows || rows.length === 0) return { synced: 0, error: null };
    const { url, key } = getSupabaseActiveCredentials();
    const chunkSize = 100;
    let synced = 0;

    // Partition by exact key signature so PostgREST never throws PGRST102 ("All object keys must match")
    const groups = new Map();
    for (const row of rows) {
        const sig = Object.keys(row).sort().join(',');
        if (!groups.has(sig)) groups.set(sig, []);
        groups.get(sig).push(row);
    }

    for (const groupRows of groups.values()) {
        for (let i = 0; i < groupRows.length; i += chunkSize) {
            const chunk = groupRows.slice(i, i + chunkSize);
            let chunkError = null;

            if (supabaseClient) {
                try {
                    const opts = onConflict ? { onConflict } : undefined;
                    const { error } = await supabaseClient.from(table).upsert(chunk, opts);
                    if (!error) {
                        synced += chunk.length;
                        continue;
                    }
                    chunkError = error;
                } catch (e) {
                    chunkError = e;
                }
            }

            const restRes = await supabaseRestUpsert(url, key, table, chunk, onConflict);
            if (!restRes.error) {
                synced += chunk.length;
            } else {
                console.warn(`Supabase upsert warning (${table}):`, restRes.error || chunkError);
                return { synced, error: restRes.error || chunkError };
            }
        }
    }
    return { synced, error: null };
}

async function uploadBillToSupabase(bill) {
    if (!isSupabaseConnected) return;
    if (!hasRelationalTables) {
        console.warn('Supabase tables not configured yet. Bill saved locally.');
        showToast('Saved locally. (Run SQL schema in Supabase to sync to cloud)', 'info');
        return;
    }
    try {
        const row = mapBillToSupabase(bill);
        const { error } = await supabaseUpsertTable('bills', [row]);
        if (error) {
            console.error('Supabase bill upsert error:', error);
            showToast('Cloud sync notice: ' + (error.message || 'Could not save to Supabase'), 'error');
        } else {
            console.log('Bill synced to Supabase successfully:', row.bill_number);
        }
    } catch (err) {
        console.error('Supabase uploadBill error:', err);
    }
}

async function uploadFuelToSupabase(fuel) {
    if (!isSupabaseConnected) return;
    if (!hasRelationalTables) {
        console.warn('Supabase tables not configured yet. Fuel entry saved locally.');
        showToast('Saved locally. (Run SQL schema in Supabase to sync to cloud)', 'info');
        return;
    }
    try {
        const row = mapFuelToSupabase(fuel);
        const { error } = await supabaseUpsertTable('fuel_logs', [row]);
        if (error) {
            console.error('Supabase fuel upsert error:', error);
            showToast('Cloud sync notice: ' + (error.message || 'Could not save to Supabase'), 'error');
        } else {
            console.log('Fuel log synced to Supabase successfully:', row.id);
        }
    } catch (err) {
        console.error('Supabase uploadFuel error:', err);
    }
}

function mapDriverSalaryToSupabase(salary, includePhoneColumns = hasDriverSalaryPhoneColumns === true) {
    const vUUID = salary.vehicleId ? getVehicleUUID(salary.vehicleId) : null;
    const row = {
        date: salary.date,
        driver_name: salary.driverName,
        amount: parseFloat(salary.amount) || 0,
        status: salary.status || 'paid',
        vehicle_id: vUUID,
        notes: salary.notes || null,
        updated_at: new Date().toISOString()
    };
    if (salary.id && isValidUUID(salary.id)) {
        row.id = salary.id;
    }
    if (includePhoneColumns) {
        row.driver_phone = salary.driverPhone || null;
        row.whatsapp_sent = Boolean(salary.whatsappSent);
        row.whatsapp_sent_at = salary.whatsappSentAt || null;
    }
    return row;
}

function mapDriverSalaryFromSupabase(row) {
    const meta = getSalaryMetaMap()[String(row.id)] || {};
    const bookPhone = getEmployeePhoneForName(row.driver_name);
    const driverPhone = row.driver_phone || meta.driverPhone || bookPhone || '';
    if (row.driver_phone) {
        saveEmployeePhone(row.driver_name, row.driver_phone);
    }
    return {
        id: row.id,
        date: row.date,
        driverName: row.driver_name,
        driverPhone,
        amount: parseFloat(row.amount) || 0,
        status: row.status || 'paid',
        vehicleId: row.vehicle_id || '',
        notes: row.notes || '',
        whatsappSent: Boolean(row.whatsapp_sent || meta.whatsappSent),
        whatsappSentAt: row.whatsapp_sent_at || meta.whatsappSentAt || null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        _fromCloud: true
    };
}

async function uploadDriverSalaryToSupabase(salary) {
    if (!isSupabaseConnected || !hasRelationalTables) return;
    try {
        const enriched = enrichSalaryWithPhoneMeta(salary);
        let row = mapDriverSalaryToSupabase(enriched, hasDriverSalaryPhoneColumns === true);
        let { error } = await supabaseUpsertTable('driver_salaries', [row]);
        if (error && hasDriverSalaryPhoneColumns === true) {
            const msg = String(error.message || '').toLowerCase();
            if (msg.includes('driver_phone') || msg.includes('whatsapp_sent') || msg.includes('42703') || msg.includes('pgrst204')) {
                hasDriverSalaryPhoneColumns = false;
                row = mapDriverSalaryToSupabase(enriched, false);
                const retry = await supabaseUpsertTable('driver_salaries', [row]);
                error = retry.error;
            }
        }
        if (error) {
            console.error('Supabase driver salary upsert error:', error);
        } else {
            console.log('Driver salary synced to Supabase successfully:', salary.driverName);
        }
    } catch (err) {
        console.error('Supabase uploadDriverSalary error:', err);
    }
}

async function supabaseDeleteById(table, id) {
    if (!isSupabaseConnected || !hasRelationalTables || !isValidUUID(id)) return { error: null };
    const { url, key } = getSupabaseActiveCredentials();
    if (supabaseClient) {
        try {
            const { error } = await supabaseClient.from(table).delete().eq('id', id);
            if (!error) return { error: null };
            console.warn(`Supabase SDK delete notice (${table}), trying REST:`, error);
        } catch (e) {
            console.warn(`Supabase SDK delete exception (${table}), trying REST:`, e);
        }
    }
    return supabaseRestDelete(url, key, table, id);
}

async function deleteDriverSalaryFromSupabase(id) {
    try {
        await supabaseDeleteById('driver_salaries', id);
    } catch (err) {
        console.error('Supabase deleteDriverSalary error:', err);
    }
}

async function uploadVehicleServiceToSupabase(service) {
    if (!isSupabaseConnected || !hasRelationalTables) return;
    try {
        const row = mapVehicleServiceToSupabase(service);
        const { error } = await supabaseUpsertTable('vehicle_services', [row]);
        if (error) {
            console.error('Supabase vehicle service upsert error:', error);
        } else {
            console.log('Vehicle service synced to Supabase successfully:', service.serviceType, service.amount);
        }
    } catch (err) {
        console.error('Supabase uploadVehicleService error:', err);
    }
}

async function deleteVehicleServiceFromSupabase(id) {
    try {
        await supabaseDeleteById('vehicle_services', id);
    } catch (err) {
        console.error('Supabase deleteVehicleService error:', err);
    }
}

async function persistFleetToSupabase() {
    if (!isSupabaseConnected) return;
    try {
        const payload = {
            vehicles: getVehicles(),
            bills: getBills(),
            fuel: getFuelLogs(),
            services: getVehicleServices(),
            notifications: getNotifications(),
            billCounter: getStore(STORAGE_KEYS.billCounter) || 0,
            updatedAt: new Date().toISOString()
        };

        const { url, key } = getSupabaseActiveCredentials();
        const uploadUrl = `${url}/storage/v1/object/${SUPABASE_STORAGE_BUCKET}/fleet_data.json`;

        await fetch(uploadUrl, {
            method: 'POST',
            headers: {
                'apikey': key,
                'Authorization': `Bearer ${key}`,
                'Content-Type': 'application/json',
                'x-upsert': 'true'
            },
            body: JSON.stringify(payload)
        }).catch(err => console.warn('Supabase cloud bucket sync warning:', err));
    } catch (e) {
        console.warn('persistFleetToSupabase notice:', e);
    }
}

// Fast view refresher that renders ONLY active view & marks off-screen tabs dirty
function refreshActiveViews() {
    if (typeof populateVehicleDropdowns === 'function') populateVehicleDropdowns();
    if (typeof populateDriverDropdowns === 'function') populateDriverDropdowns();
    markOffscreenPagesDirty(currentPage);
    dirtyPages.delete(currentPage);

    if (currentPage === 'dashboard') {
        renderDashboard();
    } else if (currentPage === 'vehicles') {
        if (typeof renderVehicles === 'function') renderVehicles();
    } else if (currentPage === 'billing') {
        if (typeof renderBills === 'function') renderBills();
    } else if (currentPage === 'fuel') {
        if (typeof renderFuelLogs === 'function') renderFuelLogs();
    } else if (currentPage === 'reports') {
        if (typeof renderReports === 'function') renderReports();
    } else if (currentPage === 'bookings') {
        if (typeof renderWebsiteBookings === 'function') renderWebsiteBookings();
    } else if (currentPage === 'admin') {
        if (typeof renderAdminSettings === 'function') renderAdminSettings();
    }
}

let supabaseManualLocalSession = false;
let supabaseConnectPromise = null;
let supabaseReconnectTimer = null;
let supabaseReconnectAttempt = 0;

function clearSupabaseReconnectTimer() {
    if (supabaseReconnectTimer) {
        clearTimeout(supabaseReconnectTimer);
        supabaseReconnectTimer = null;
    }
    supabaseReconnectAttempt = 0;
}

let supabaseKeepaliveTimer = null;
let supabaseHealthCheckInFlight = false;

function scheduleSupabaseAutoReconnect() {
    if (isSupabaseConnected || supabaseManualLocalSession || supabaseReconnectTimer) return;
    const delays = [2500, 5000, 10000, 20000, 30000];
    const delay = delays[Math.min(supabaseReconnectAttempt, delays.length - 1)];
    supabaseReconnectAttempt++;
    supabaseReconnectTimer = setTimeout(() => {
        supabaseReconnectTimer = null;
        if (!isSupabaseConnected && !supabaseManualLocalSession) {
            initSupabase();
        }
    }, delay);
}

async function verifyAndRecoverSupabaseConnection() {
    if (supabaseManualLocalSession || supabaseHealthCheckInFlight) return false;
    supabaseHealthCheckInFlight = true;
    try {
        if (!isSupabaseConnected) {
            clearSupabaseReconnectTimer();
            return await initSupabase();
        }
        const { url, key } = getSupabaseActiveCredentials();
        const probe = await supabaseRestSelect(url, key, 'vehicles', 'select=id&limit=1');
        if (probe.error) {
            const status = probe.error.status;
            const errMsg = String(probe.error.message || '').toLowerCase();
            const isMissingTableOnly = status === 404 || errMsg.includes('pgrst205') || errMsg.includes('does not exist');
            if (probe.error.isNetworkError || status === 401 || status === 403 || !isMissingTableOnly) {
                isSupabaseConnected = false;
                supabaseClient = null;
                updateSupabaseUI(false, 'Reconnecting to Supabase...');
                scheduleSupabaseAutoReconnect();
                return false;
            }
        }
        return true;
    } catch (_) {
        return false;
    } finally {
        supabaseHealthCheckInFlight = false;
    }
}

function startSupabaseKeepalive() {
    if (supabaseKeepaliveTimer) clearInterval(supabaseKeepaliveTimer);
    supabaseKeepaliveTimer = setInterval(() => {
        if (!document.hidden && !supabaseManualLocalSession) {
            verifyAndRecoverSupabaseConnection();
        }
    }, 25000);
}
startSupabaseKeepalive();

async function ensureSupabaseRealtimeClient(url, key) {
    if (supabaseClient || !hasRelationalTables) return;
    const ready = await waitForSupabaseSDK(4000);
    if (ready && !supabaseClient && isSupabaseConnected && hasRelationalTables) {
        try {
            supabaseClient = window.supabase.createClient(url, key, {
                auth: { persistSession: false, autoRefreshToken: false }
            });
            setupSupabaseRealtime();
        } catch (e) {
            console.warn('Deferred SDK realtime upgrade notice:', e);
        }
    }
}

async function initSupabase() {
    if (supabaseManualLocalSession) {
        currentStorageMethod = 'local';
        updateSupabaseUI(false, 'Local storage mode active on this session.');
        return false;
    }

    const savedUrl = getStore(STORAGE_KEYS.supabaseUrl) || DEFAULT_SUPABASE_URL;
    const savedKey = getStore(STORAGE_KEYS.supabaseKey) || DEFAULT_SUPABASE_KEY;

    const connected = await connectToSupabase(savedUrl, savedKey, false);
    if ((!connected || !hasRelationalTables) && (savedUrl !== DEFAULT_SUPABASE_URL || savedKey !== DEFAULT_SUPABASE_KEY)) {
        return connectToSupabase(DEFAULT_SUPABASE_URL, DEFAULT_SUPABASE_KEY, false);
    }
    if (!connected) {
        scheduleSupabaseAutoReconnect();
    }
    return connected;
}

window.addEventListener('online', () => {
    if (!supabaseManualLocalSession) {
        clearSupabaseReconnectTimer();
        verifyAndRecoverSupabaseConnection();
    }
});

window.addEventListener('focus', () => {
    if (!document.hidden && !supabaseManualLocalSession && !isSupabaseConnected) {
        clearSupabaseReconnectTimer();
        verifyAndRecoverSupabaseConnection();
    }
});

document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !supabaseManualLocalSession) {
        clearSupabaseReconnectTimer();
        verifyAndRecoverSupabaseConnection();
    }
});

async function connectToSupabase(url, key, verbose = true) {
    if (supabaseConnectPromise && !verbose) {
        return supabaseConnectPromise;
    }

    const runConnect = async () => {
        url = (url || DEFAULT_SUPABASE_URL).trim().replace(/\/+$/, '');
        let effectiveKey = (key || getStore(STORAGE_KEYS.supabaseKey) || DEFAULT_SUPABASE_KEY).trim();

        const connectBtn = document.getElementById('supabaseConnectBtn');
        const spinner = document.getElementById('connectBtnSpinner');
        if (connectBtn && spinner) {
            spinner.style.display = 'inline';
            connectBtn.disabled = true;
        }

        try {
            const sdkReadyNow = !!(window.supabase && typeof window.supabase.createClient === 'function');
            supabaseClient = sdkReadyNow
                ? window.supabase.createClient(url, effectiveKey, {
                    auth: { persistSession: false, autoRefreshToken: false }
                })
                : null;

            isSupabaseConnected = true;
            currentStorageMethod = 'supabase';
            supabaseManualLocalSession = false;
            clearSupabaseReconnectTimer();
            setStore(STORAGE_KEYS.supabaseUrl, url);
            setStore(STORAGE_KEYS.supabaseKey, key || effectiveKey);
            setStore(STORAGE_KEYS.storageMethod, 'supabase');
            try { localStorage.removeItem('sm_manual_local_mode'); } catch (_) {}

            // Snapshot local-only records created offline before cloud pull overwrites localStorage
            const preLocalBills = getBills();
            const preLocalFuel = getFuelLogs();
            const preLocalServices = getVehicleServices();
            const preLocalSalaries = typeof getDriverSalaries === 'function' ? getDriverSalaries() : [];

            // Test Postgres relational tables immediately (zero-wait SDK or REST API)
            let tablesFound = false;
            let queryError = null;
            try {
                const { data: vData, error: vErr } = await supabaseSelectTable('vehicles', 10);
                if (!vErr) {
                    tablesFound = true;
                    hasRelationalTables = true;
                    if (vData && vData.length > 0) {
                        setStore(STORAGE_KEYS.vehicles, vData.map(mapVehicleFromSupabase));
                    }
                } else {
                    hasRelationalTables = false;
                    queryError = vErr;
                    console.warn('Supabase relational tables check notice:', vErr);
                }
            } catch (e) {
                hasRelationalTables = false;
                queryError = { message: e?.message || 'Connection failed', isNetworkError: true };
                console.warn('Supabase table query exception:', e);
            }

            // Reject network/DNS/auth errors instead of misreporting them as connected ("SQL Setup Needed")
            if (queryError) {
                const status = queryError.status;
                const errMsg = String(queryError.message || '').toLowerCase();
                const isMissingTableOnly = status === 404 || errMsg.includes('pgrst205') || errMsg.includes('does not exist');
                if (queryError.isNetworkError || status === 401 || status === 403 || !isMissingTableOnly) {
                    throw new Error(queryError.message || 'Unable to reach Supabase project');
                }
            }

            // Update UI status immediately so sidebar/modal reflect active Supabase connection without delay
            updateSupabaseUI(true, tablesFound
                ? 'Auto-connected to live Supabase Postgres database. All records sync in real time.'
                : 'Connected to Supabase project, but database tables (bills, fuel_logs, vehicles) are not created yet. Run the SQL schema to enable saving.',
                tablesFound
            );

            // Pull latest cloud data if tables exist
            if (tablesFound) {
                await pullFromSupabase(false);

                // Sync only local-only items missing from Postgres (avoids 181 redundant startup upserts)
                const cloudBillIds = new Set(getBills().map(b => String(b.id)));
                const cloudBillNums = new Set(getBills().map(b => String(b.billNumber || '')));
                const cloudFuelIds = new Set(getFuelLogs().map(f => String(f.id)));
                const cloudServiceIds = new Set(getVehicleServices().map(s => String(s.id)));
                const cloudSalaryIds = new Set((typeof getDriverSalaries === 'function' ? getDriverSalaries() : []).map(s => String(s.id)));
                const delBillsSet = new Set(getStore('sm_deleted_bills') || []);
                const delFuelSet = new Set(getStore('sm_deleted_fuel') || []);
                const delSvcSet = new Set(getStore('sm_deleted_services') || []);
                const delSalSet = new Set(getStore('sm_deleted_salaries') || []);

                const unsyncedBills = preLocalBills.filter(b => b && b.id && !b._fromCloud && !delBillsSet.has(String(b.id)) && !cloudBillIds.has(String(b.id)) && !cloudBillNums.has(String(b.billNumber || '')));
                const unsyncedFuel = preLocalFuel.filter(f => f && f.id && !f._fromCloud && !delFuelSet.has(String(f.id)) && !cloudFuelIds.has(String(f.id)));
                const unsyncedServices = preLocalServices.filter(s => s && s.id && !s._fromCloud && !delSvcSet.has(String(s.id)) && !cloudServiceIds.has(String(s.id)));
                const unsyncedSalaries = preLocalSalaries.filter(s => s && s.id && !s._fromCloud && !delSalSet.has(String(s.id)) && !cloudSalaryIds.has(String(s.id)));

                if (unsyncedBills.length || unsyncedFuel.length || unsyncedServices.length || unsyncedSalaries.length) {
                    await Promise.all([
                        unsyncedBills.length ? supabaseUpsertTable('bills', unsyncedBills.map(mapBillToSupabase), 'bill_number') : Promise.resolve(),
                        unsyncedFuel.length ? supabaseUpsertTable('fuel_logs', unsyncedFuel.map(mapFuelToSupabase)) : Promise.resolve(),
                        unsyncedServices.length ? supabaseUpsertTable('vehicle_services', unsyncedServices.map(mapVehicleServiceToSupabase)) : Promise.resolve(),
                        unsyncedSalaries.length ? supabaseUpsertTable('driver_salaries', unsyncedSalaries.map(mapDriverSalaryToSupabase)) : Promise.resolve()
                    ]);
                    await pullFromSupabase(false);
                }
            }

            // Setup realtime immediately or upgrade once deferred SDK finishes loading
            if (hasRelationalTables) {
                if (supabaseClient) {
                    setupSupabaseRealtime();
                } else {
                    ensureSupabaseRealtimeClient(url, effectiveKey);
                }
            }

            // Refresh UI smoothly without freezing desktop thread
            refreshActiveViews();

            // Keep storage bucket backup non-blocking
            persistFleetToSupabase();

            if (verbose) {
                if (tablesFound) {
                    showToast('Connected to Supabase Cloud Database! ☁️🚀', 'success');
                } else {
                    showToast('Connected to Supabase! Run SQL schema to create tables.', 'warning');
                }
            }
            return true;
        } catch (err) {
            console.error('Connection failed:', err);
            isSupabaseConnected = false;
            supabaseClient = null;
            updateSupabaseUI(false, `Retrying auto-connect... (${err.message || 'Check network'})`);
            scheduleSupabaseAutoReconnect();
            if (verbose) showToast(`Connection failed: ${err.message}`, 'error');
            return false;
        } finally {
            if (connectBtn && spinner) {
                spinner.style.display = 'none';
                connectBtn.disabled = false;
            }
        }
    };

    const p = runConnect();
    supabaseConnectPromise = p;
    try {
        return await p;
    } finally {
        if (supabaseConnectPromise === p) {
            supabaseConnectPromise = null;
        }
    }
}

async function seedDefaultVehiclesToCloud() {
    if (!supabaseClient) return;
    try {
        const toInsert = DEFAULT_VEHICLES.map(v => ({
            name: v.name,
            number: v.number,
            type: v.type,
            status: v.status,
            color: v.color
        }));
        const { data, error } = await supabaseClient.from('vehicles').upsert(toInsert, { onConflict: 'number' }).select();
        if (!error && data) {
            setStore(STORAGE_KEYS.vehicles, data.map(mapVehicleFromSupabase));
        }
    } catch (e) {
        console.error('Error seeding vehicles:', e);
    }
}

let realtimePullDebounceTimer = null;
function scheduleRealtimePull() {
    if (realtimePullDebounceTimer) clearTimeout(realtimePullDebounceTimer);
    realtimePullDebounceTimer = setTimeout(() => {
        realtimePullDebounceTimer = null;
        pullFromSupabase(false);
    }, 350);
}

function mergeCloudWithRecentLocal(cloudList, localList, pullStartedMs) {
    const cutoff = pullStartedMs - 3000;
    const localMap = new Map((localList || []).filter(x => x && x.id).map(x => [String(x.id), x]));
    const seenIds = new Set();
    const merged = (cloudList || []).map(cItem => {
        const key = String(cItem.id);
        seenIds.add(key);
        const lItem = localMap.get(key);
        if (lItem) {
            const lTime = Date.parse(lItem.updatedAt || lItem.createdAt || '') || 0;
            const cTime = Date.parse(cItem.updatedAt || cItem.createdAt || '') || 0;
            if (lTime >= cutoff && lTime >= cTime) {
                return { ...cItem, ...lItem };
            }
        }
        return cItem;
    });
    for (const lItem of (localList || [])) {
        if (!lItem || !lItem.id) continue;
        if (!seenIds.has(String(lItem.id))) {
            const lTime = Date.parse(lItem.updatedAt || lItem.createdAt || '') || 0;
            if (lTime >= cutoff) merged.unshift(lItem);
        }
    }
    return merged;
}

function setupSupabaseRealtime() {
    if (!supabaseClient || !hasRelationalTables) return;
    try {
        if (typeof supabaseClient.removeAllChannels === 'function') {
            supabaseClient.removeAllChannels();
        }
        supabaseClient
            .channel('fleet_sync_channel')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'bills' }, () => {
                console.log('Realtime bill update detected');
                scheduleRealtimePull();
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'fuel_logs' }, () => {
                console.log('Realtime fuel update detected');
                scheduleRealtimePull();
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'vehicles' }, () => {
                console.log('Realtime vehicles update detected');
                scheduleRealtimePull();
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'vehicle_services' }, () => {
                console.log('Realtime vehicle services update detected');
                scheduleRealtimePull();
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'driver_salaries' }, () => {
                console.log('Realtime driver salary update detected');
                scheduleRealtimePull();
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, async (payload) => {
                console.log('Realtime website booking update detected', payload);
                if (typeof loadWebsiteBookings === 'function') {
                    await loadWebsiteBookings(false);
                }
            })
            .subscribe((status) => {
                if (status === 'SUBSCRIBED') {
                    clearSupabaseReconnectTimer();
                } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                    console.warn('Realtime channel state:', status);
                    if (!supabaseManualLocalSession) {
                        setTimeout(() => {
                            if (typeof verifyAndRecoverSupabaseConnection === 'function') {
                                verifyAndRecoverSupabaseConnection();
                            }
                        }, 3000);
                    }
                }
            });
    } catch (e) {
        console.warn('Realtime subscription warning:', e);
    }
}

async function pullFromSupabase(showToastMsg = true) {
    if (!isSupabaseConnected) {
        if (showToastMsg) showToast('Not connected to Supabase', 'error');
        return;
    }

    const pullStartedMs = Date.now();
    try {
        let pulledData = false;

        const deletedBills = getStore('sm_deleted_bills') || [];
        const deletedFuel = getStore('sm_deleted_fuel') || [];
        const deletedServices = getStore('sm_deleted_services') || [];
        const deletedSalaries = getStore('sm_deleted_salaries') || [];

        // 1. Pull all relational tables in parallel (works via SDK or direct REST API)
        if (hasRelationalTables) {
            try {
                const [vRes, bRes, fRes, svRes, sRes] = await Promise.all([
                    supabaseSelectTable('vehicles'),
                    supabaseSelectTable('bills'),
                    supabaseSelectTable('fuel_logs'),
                    supabaseSelectTable('vehicle_services'),
                    supabaseSelectTable('driver_salaries')
                ]);

                if (!vRes.error && vRes.data) {
                    const cloudVehicles = vRes.data.map(mapVehicleFromSupabase).filter(v => !isVehicleDeleted(v));
                    const cloudPlates = new Set(cloudVehicles.map(v => normalizePlateNumber(v.number)));
                    const localUnsynced = getVehicles().filter(lv => !isVehicleDeleted(lv) && !cloudPlates.has(normalizePlateNumber(lv.number)));
                    if (cloudVehicles.length > 0 || localUnsynced.length > 0 || vRes.data.length > 0) {
                        saveVehicles([...cloudVehicles, ...localUnsynced]);
                    }
                    pulledData = true;
                }

                if (!bRes.error && bRes.data) {
                    const validBills = bRes.data.map(mapBillFromSupabase).filter(b => !deletedBills.includes(String(b.id)) && !deletedBills.includes(String(b.billNumber)));
                    const mergedBills = mergeCloudWithRecentLocal(validBills, getBills(), pullStartedMs).sort(compareBillsNewestFirst);
                    setStore(STORAGE_KEYS.bills, mergedBills);
                    recalibrateBillCounter();
                    pulledData = true;
                }

                if (!fRes.error && fRes.data) {
                    const validFuel = fRes.data.map(mapFuelFromSupabase).filter(f => !deletedFuel.includes(String(f.id)));
                    setStore(STORAGE_KEYS.fuel, mergeCloudWithRecentLocal(validFuel, getFuelLogs(), pullStartedMs));
                    pulledData = true;
                }

                if (!svRes.error && svRes.data) {
                    const validServices = svRes.data.map(mapVehicleServiceFromSupabase).filter(s => !deletedServices.includes(String(s.id)));
                    saveVehicleServices(mergeCloudWithRecentLocal(validServices, getVehicleServices(), pullStartedMs));
                    pulledData = true;
                }

                if (!sRes.error && sRes.data) {
                    if (sRes.data.length > 0) {
                        hasDriverSalaryPhoneColumns = Object.prototype.hasOwnProperty.call(sRes.data[0], 'driver_phone');
                    }
                    await pullSalaryWhatsAppSettingsFromSupabase();
                    const validSalaries = sRes.data.map(mapDriverSalaryFromSupabase).filter(s => !deletedSalaries.includes(String(s.id)));
                    saveDriverSalaries(mergeCloudWithRecentLocal(validSalaries, getDriverSalaries(), pullStartedMs));
                    pulledData = true;
                } else {
                    await pullSalaryWhatsAppSettingsFromSupabase();
                }
            } catch (tableErr) {
                console.warn('Table query note:', tableErr);
            }
        }

        // 2. Fallback to Cloud Storage Bucket only if tables aren't ready or bills/fuel empty
        if (!hasRelationalTables || getBills().length === 0 || getFuelLogs().length === 0) {
            try {
                const publicUrl = `${DEFAULT_SUPABASE_URL}/storage/v1/object/public/${SUPABASE_STORAGE_BUCKET}/fleet_data.json?t=${Date.now()}`;
                const res = await fetch(publicUrl);
                if (res.ok) {
                    const cloudJson = await res.json();
                    if (cloudJson) {
                        if (cloudJson.vehicles && cloudJson.vehicles.length > 0 && !hasRelationalTables) {
                            setStore(STORAGE_KEYS.vehicles, cloudJson.vehicles);
                        }
                        if (cloudJson.bills && cloudJson.bills.length > 0 && (!hasRelationalTables || getBills().length === 0)) {
                            const validBills = cloudJson.bills.filter(b => !deletedBills.includes(String(b.id)) && !deletedBills.includes(String(b.billNumber)));
                            setStore(STORAGE_KEYS.bills, validBills);
                        }
                        if (cloudJson.fuel && cloudJson.fuel.length > 0 && (!hasRelationalTables || getFuelLogs().length === 0)) {
                            const validFuel = cloudJson.fuel.filter(f => !deletedFuel.includes(String(f.id)));
                            setStore(STORAGE_KEYS.fuel, validFuel);
                        }
                        if (cloudJson.services && cloudJson.services.length > 0 && (!hasRelationalTables || getVehicleServices().length === 0)) {
                            const validServices = cloudJson.services.filter(s => !deletedServices.includes(String(s.id)));
                            saveVehicleServices(validServices);
                        }
                        if (cloudJson.billCounter) {
                            const cur = recalibrateBillCounter();
                            const safeVal = Math.max(cur, parseInt(cloudJson.billCounter, 10) || 0);
                            setStore(STORAGE_KEYS.billCounter, safeVal);
                        }
                        pulledData = true;
                    }
                }
            } catch (bucketErr) {
                console.warn('Bucket fetch note:', bucketErr);
            }
        }

        // Recalibrate bill sequence after sync
        recalibrateBillCounter();

        // Refresh UI smoothly without freezing desktop thread
        refreshActiveViews();

        if (showToastMsg) {
            showToast(pulledData ? 'Pulled latest cloud data successfully! ☁️' : 'Supabase storage is up to date ☁️', 'success');
        }
    } catch (e) {
        console.error('Failed to pull from Supabase:', e);
        if (showToastMsg) showToast('Failed to pull cloud data', 'error');
    }
}

async function syncLocalToSupabase(showSuccessToast = true) {
    if (!isSupabaseConnected) {
        showToast('Please connect to Supabase first', 'error');
        return;
    }

    if (!hasRelationalTables) {
        if (showSuccessToast) showToast('Supabase tables not found. Run SQL schema in Supabase first!', 'warning');
        return;
    }

    const bills = getBills();
    const fuel = getFuelLogs();
    const services = getVehicleServices();
    const salaries = typeof getDriverSalaries === 'function' ? getDriverSalaries() : [];

    if (showSuccessToast) showToast('Syncing records to Supabase Cloud...', 'info');

    try {
        const [vehRes, billsRes, fuelRes, srvRes, salRes] = await Promise.all([
            supabaseUpsertTable('vehicles', getVehicles().map(mapVehicleToSupabase), 'number'),
            supabaseUpsertTable('bills', bills.map(mapBillToSupabase), 'bill_number'),
            supabaseUpsertTable('fuel_logs', fuel.map(mapFuelToSupabase)),
            supabaseUpsertTable('vehicle_services', services.map(mapVehicleServiceToSupabase)),
            supabaseUpsertTable('driver_salaries', salaries.map(s => mapDriverSalaryToSupabase(enrichSalaryWithPhoneMeta(s))))
        ]);

        await syncSalaryWhatsAppSettingsToSupabase();
        await persistFleetToSupabase();
        if (showSuccessToast) {
            showToast(`✅ Synced ${billsRes.synced}/${bills.length} bills, ${fuelRes.synced}/${fuel.length} fuel logs, ${srvRes.synced}/${services.length} services & ${salRes.synced}/${salaries.length} driver salaries to Supabase! 🚀☁️`, 'success');
        }
    } catch (e) {
        console.error('Sync error:', e);
        if (showSuccessToast) showToast('Sync error: ' + e.message, 'error');
    }
}
window.syncLocalToSupabase = syncLocalToSupabase;

async function checkSupabaseTables(verbose = true) {
    if (!isSupabaseConnected) {
        if (verbose) showToast('Connecting to Supabase...', 'info');
        return connectToSupabase(null, null, verbose);
    }
    if (verbose) showToast('Verifying database tables in Supabase...', 'info');

    try {
        const { data, error } = await supabaseSelectTable('vehicles', 5);
        if (error) {
            hasRelationalTables = false;
            updateSupabaseUI(true, 'Tables not found: ' + (error.message || 'PGRST205 error'), false);
            if (verbose) showToast('Database tables not found. Run the SQL schema in Supabase!', 'error');
            return false;
        } else {
            hasRelationalTables = true;
            updateSupabaseUI(true, 'Live Postgres database active. All records sync with Supabase.', true);
            if (data && data.length > 0) {
                const cloudVehicles = data.map(mapVehicleFromSupabase).filter(v => !isVehicleDeleted(v));
                saveVehicles(cloudVehicles);
                populateVehicleDropdowns();
                renderVehicles();
            }
            // Auto sync local bills & fuel to cloud
            await syncLocalToSupabase(true);
            return true;
        }
    } catch (err) {
        hasRelationalTables = false;
        updateSupabaseUI(true, 'Connection check failed: ' + err.message, false);
        if (verbose) showToast('Connection check failed: ' + err.message, 'error');
        return false;
    }
}
window.checkSupabaseTables = checkSupabaseTables;

function updateSupabaseUI(connected, message, tablesReady = true) {
    const pill = document.getElementById('cloudStatusBtn');
    const label = document.getElementById('cloudLabel');
    const sidebarTag = document.getElementById('sidebarCloudTag');
    const statusCard = document.getElementById('supabaseStatusCard');
    const statusTitle = document.getElementById('supabaseStatusTitle');
    const statusDesc = document.getElementById('supabaseStatusDesc');
    const badge = document.getElementById('storageBadge');
    const optSupabase = document.getElementById('storageOptSupabase');
    const optLocal = document.getElementById('storageOptLocal');
    const missingBanner = document.getElementById('supabaseTablesMissingBanner');

    if (connected) {
        if (tablesReady) {
            if (pill) {
                pill.className = 'cloud-status-pill connected';
                if (label) label.textContent = 'Supabase Active';
            }
            if (sidebarTag) {
                sidebarTag.className = 'sidebar-cloud-tag connected';
                sidebarTag.textContent = 'Online';
            }
            if (statusCard) {
                statusCard.className = 'supabase-status-card connected';
            }
            if (statusTitle) statusTitle.textContent = 'Supabase Cloud Database: Active ✅';
            const adminCloudEl = document.getElementById('adminCloudStatus');
            if (adminCloudEl) adminCloudEl.textContent = 'Supabase Active';
            if (statusDesc) statusDesc.textContent = message || 'Live Postgres database active. All fleet records, bills, and fuel entries sync directly with Supabase.';
            if (badge) {
                badge.textContent = 'Supabase Cloud Active';
                badge.style.background = '';
                badge.style.color = '';
            }
            if (missingBanner) missingBanner.style.display = 'none';
        } else {
            // Connected to project, but tables not created in SQL editor yet
            if (pill) {
                pill.className = 'cloud-status-pill warning';
                if (label) label.textContent = 'SQL Tables Missing';
            }
            if (sidebarTag) {
                sidebarTag.className = 'sidebar-cloud-tag warning';
                sidebarTag.textContent = 'SQL Setup Needed';
            }
            if (statusCard) {
                statusCard.className = 'supabase-status-card warning';
            }
            if (statusTitle) statusTitle.textContent = 'Supabase Connected (SQL Setup Required) ⚠️';
            if (statusDesc) statusDesc.textContent = message || 'Project connected, but database tables (bills, fuel_logs, vehicles) have not been created yet in Supabase.';
            if (badge) {
                badge.textContent = 'Tables Not Created';
                badge.style.background = 'rgba(239, 82, 38, 0.2)';
                badge.style.color = 'var(--orange, #EF5226)';
            }
            if (missingBanner) missingBanner.style.display = 'block';
        }
        if (optSupabase) optSupabase.classList.add('active');
        if (optLocal) optLocal.classList.remove('active');
    } else {
        if (pill) {
            pill.className = 'cloud-status-pill';
            if (label) label.textContent = 'Local Storage';
        }
        if (sidebarTag) {
            sidebarTag.className = 'sidebar-cloud-tag';
            sidebarTag.textContent = 'Offline';
        }
        if (statusCard) {
            statusCard.className = 'supabase-status-card disconnected';
        }
        if (statusTitle) statusTitle.textContent = 'Local Storage Mode';
        if (statusDesc) statusDesc.textContent = message || 'Data stored locally on this device. Connect Supabase to enable cloud persistence.';
        if (badge) {
            badge.textContent = 'Local Only';
            badge.style.background = '';
            badge.style.color = '';
        }
        if (missingBanner) missingBanner.style.display = 'none';
        if (optSupabase) optSupabase.classList.remove('active');
        if (optLocal) optLocal.classList.add('active');
    }
}

function setStorageEngine(method) {
    if (method === 'supabase') {
        supabaseManualLocalSession = false;
        clearSupabaseReconnectTimer();
        try { localStorage.removeItem('sm_manual_local_mode'); } catch (_) {}
        const savedUrl = getStore(STORAGE_KEYS.supabaseUrl) || DEFAULT_SUPABASE_URL;
        const savedKey = getStore(STORAGE_KEYS.supabaseKey) || DEFAULT_SUPABASE_KEY;
        connectToSupabase(savedUrl, savedKey, true);
    } else {
        supabaseManualLocalSession = true;
        clearSupabaseReconnectTimer();
        currentStorageMethod = 'local';
        isSupabaseConnected = false;
        setStore(STORAGE_KEYS.storageMethod, 'local');
        updateSupabaseUI(false, 'Local storage mode selected for this session. Auto-connects again on next load.');
        showToast('Storage method changed to Local Storage', 'info');
    }
}

function openSupabaseModal() {
    const modal = document.getElementById('supabaseModal');
    const urlInput = document.getElementById('supabaseUrlInput');
    const keyInput = document.getElementById('supabaseKeyInput');

    const savedUrl = getStore(STORAGE_KEYS.supabaseUrl) || DEFAULT_SUPABASE_URL;

    if (urlInput) urlInput.value = savedUrl;

    // SECURITY: NEVER display the raw API key in the UI or input field
    if (keyInput) {
        keyInput.value = '';
        const hasKey = !!(getStore(STORAGE_KEYS.supabaseKey) || DEFAULT_SUPABASE_KEY);
        keyInput.placeholder = hasKey
            ? '•••••••••••••••••••••••• (Key Configured & Secured)'
            : 'Enter Supabase Publishable Key';
    }

    if (modal) modal.classList.add('show');

    // Auto-connect right away if currently disconnected when user opens Cloud panel
    if (!isSupabaseConnected && !supabaseManualLocalSession) {
        clearSupabaseReconnectTimer();
        initSupabase();
    }
}

function closeSupabaseModal() {
    const modal = document.getElementById('supabaseModal');
    if (modal) modal.classList.remove('show');
}

function toggleKeyVisibility() {
    // Disabled for security: API keys are never revealed in plain text
}

async function saveSupabaseConfig(event) {
    event.preventDefault();
    const url = document.getElementById('supabaseUrlInput').value.trim();
    let key = document.getElementById('supabaseKeyInput').value.trim();

    // If key is left blank, preserve existing configured key
    if (!key) {
        key = getStore(STORAGE_KEYS.supabaseKey) || DEFAULT_SUPABASE_KEY;
    }

    const ok = await connectToSupabase(url, key, true);
    if (ok) {
        closeSupabaseModal();
    }
}

function disconnectSupabase() {
    if (!confirm('Disconnect from Supabase for this session? The app will auto-connect again on next reload.')) return;
    supabaseManualLocalSession = true;
    clearSupabaseReconnectTimer();
    supabaseClient = null;
    isSupabaseConnected = false;
    hasRelationalTables = false;
    currentStorageMethod = 'local';
    setStore(STORAGE_KEYS.storageMethod, 'local');
    updateSupabaseUI(false, 'Disconnected for this session. Auto-connects on next load.');
    showToast('Disconnected from Supabase for this session.', 'info');
}

async function resetDatabase() {
    const confirmed = confirm('⚠️ ARE YOU SURE YOU WANT TO RESET THE DATABASE?\n\nThis will permanently clear:\n• All bills and invoices\n• All fuel logs\n• All vehicle service & maintenance logs\n• All driver salaries\n• Reset bill counter to SM-0001\n• Reset vehicles to the default 3 vehicles\n\nAre you sure you want to proceed?');
    if (!confirmed) return;

    try {
        showToast('Resetting database...', 'info');

        // 1. Reset Local Storage data
        setStore(STORAGE_KEYS.bills, []);
        setStore(STORAGE_KEYS.fuel, []);
        setStore(STORAGE_KEYS.services, []);
        setStore(STORAGE_KEYS.notifications, []);
        setStore(STORAGE_KEYS.billCounter, 0);
        setStore(STORAGE_KEYS.vehicles, DEFAULT_VEHICLES);
        saveDriverSalaries([]);

        // 2. If Supabase is connected, clear cloud tables
        if (supabaseClient) {
            try {
                await supabaseClient.from('bills').delete().neq('id', '00000000-0000-0000-0000-000000000000');
                await supabaseClient.from('fuel_logs').delete().neq('id', '00000000-0000-0000-0000-000000000000');
                await supabaseClient.from('vehicle_services').delete().neq('id', '00000000-0000-0000-0000-000000000000');
                await supabaseClient.from('driver_salaries').delete().neq('id', '00000000-0000-0000-0000-000000000000');
                const toInsert = DEFAULT_VEHICLES.map(v => ({
                    name: v.name,
                    number: v.number,
                    type: v.type,
                    status: v.status,
                    color: v.color
                }));
                await supabaseClient.from('vehicles').upsert(toInsert, { onConflict: 'number' });
            } catch (cloudErr) {
                console.warn('Supabase cloud reset warning:', cloudErr);
            }
        }

        // 3. Re-render UI views
        if (typeof renderDashboard === 'function') renderDashboard();
        if (typeof renderBills === 'function') renderBills();
        if (typeof renderFuelLogs === 'function') renderFuelLogs();
        if (typeof renderVehicles === 'function') renderVehicles();
        if (typeof renderReports === 'function') renderReports();
        if (typeof updateNotificationsUI === 'function') updateNotificationsUI();

        showToast('✅ Database reset successfully! All data cleared to fresh state.', 'success');
        if (typeof closeSupabaseModal === 'function') closeSupabaseModal();
    } catch (e) {
        console.error('Reset error:', e);
        showToast('Error resetting database: ' + e.message, 'error');
    }
}
window.resetDatabase = resetDatabase;


const SUPABASE_SCHEMA_SQL = `-- ========================================================
-- SRI MOORTHY TRANSPORT - SUPABASE DATABASE SETUP
-- Paste and run this in your Supabase SQL Editor:
-- https://supabase.com/dashboard/project/gusrwwwoammurxzwywmy/sql/new
-- ========================================================

-- 1. VEHICLES TABLE
CREATE TABLE IF NOT EXISTS public.vehicles (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    name TEXT NOT NULL,
    number TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'maintenance')),
    color TEXT DEFAULT '#EF5226',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. BILLS TABLE
CREATE TABLE IF NOT EXISTS public.bills (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    bill_number TEXT NOT NULL UNIQUE,
    date DATE NOT NULL,
    vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
    customer_name TEXT,
    customer_phone TEXT,
    from_location TEXT NOT NULL,
    to_location TEXT NOT NULL,
    goods_desc TEXT,
    is_local_income BOOLEAN DEFAULT false,
    add_to_driver_salary BOOLEAN DEFAULT false,
    driver_name TEXT,
    driver_salary_amount NUMERIC(12,2) DEFAULT 0,
    driver_salary_status TEXT DEFAULT 'paid' CHECK (driver_salary_status IN ('paid', 'unpaid')),
    line_items JSONB DEFAULT '[]'::jsonb,
    subtotal NUMERIC(12,2) DEFAULT 0,
    gst_percent NUMERIC(5,2) DEFAULT 0,
    gst NUMERIC(12,2) DEFAULT 0,
    grand_total NUMERIC(12,2) DEFAULT 0,
    amount_paid NUMERIC(12,2) DEFAULT 0,
    balance NUMERIC(12,2) DEFAULT 0,
    payment_status TEXT DEFAULT 'unpaid' CHECK (payment_status IN ('paid', 'unpaid', 'partial')),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. FUEL LOGS TABLE
CREATE TABLE IF NOT EXISTS public.fuel_logs (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    date DATE NOT NULL,
    vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
    station TEXT,
    fuel_type TEXT DEFAULT 'diesel' CHECK (fuel_type IN ('diesel', 'petrol')),
    litres NUMERIC(10,2) NOT NULL,
    rate NUMERIC(10,2) NOT NULL,
    total_amount NUMERIC(12,2) NOT NULL,
    odometer NUMERIC(12,0),
    driver TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. DRIVER SALARIES TABLE
CREATE TABLE IF NOT EXISTS public.driver_salaries (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    date DATE NOT NULL,
    driver_name TEXT NOT NULL,
    driver_phone TEXT,
    amount NUMERIC(12,2) NOT NULL,
    status TEXT DEFAULT 'paid' CHECK (status IN ('paid', 'unpaid')),
    vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
    notes TEXT,
    whatsapp_sent BOOLEAN DEFAULT false,
    whatsapp_sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. VEHICLE SERVICE & MAINTENANCE EXPENSES TABLE
CREATE TABLE IF NOT EXISTS public.vehicle_services (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    date DATE NOT NULL,
    vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
    service_type TEXT NOT NULL,
    amount NUMERIC(12,2) NOT NULL,
    garage TEXT,
    odometer NUMERIC(12,0),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. APP SETTINGS TABLE
CREATE TABLE IF NOT EXISTS public.app_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. PERFORMANCE INDEXES
CREATE INDEX IF NOT EXISTS idx_bills_vehicle_id ON public.bills(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_bills_date ON public.bills(date DESC);
CREATE INDEX IF NOT EXISTS idx_fuel_logs_vehicle_id ON public.fuel_logs(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_fuel_logs_date ON public.fuel_logs(date DESC);
CREATE INDEX IF NOT EXISTS idx_driver_salaries_date ON public.driver_salaries(date DESC);
CREATE INDEX IF NOT EXISTS idx_driver_salaries_driver ON public.driver_salaries(driver_name);
CREATE INDEX IF NOT EXISTS idx_vehicle_services_vehicle_id ON public.vehicle_services(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_services_date ON public.vehicle_services(date DESC);

-- 8. SEED DEFAULT FLEET VEHICLES
INSERT INTO public.vehicles (name, number, type, color, status)
VALUES 
    ('TATA ACE', 'TN68C6003', 'TATA ACE', '#EF5226', 'active'),
    ('TATA ACE', 'TN68W2419', 'TATA ACE', '#3b82f6', 'active'),
    ('DOST+', 'TN82K1945', 'DOST+', '#10b981', 'active')
ON CONFLICT (number) DO NOTHING;

-- 9. ENABLE ROW LEVEL SECURITY (RLS)
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fuel_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.driver_salaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

-- 10. RLS POLICIES (FULL READ & WRITE ACCESS)
DROP POLICY IF EXISTS "Allow public read access to vehicles" ON public.vehicles;
DROP POLICY IF EXISTS "Allow public write access to vehicles" ON public.vehicles;
CREATE POLICY "Allow public read access to vehicles" ON public.vehicles FOR SELECT USING (true);
CREATE POLICY "Allow public write access to vehicles" ON public.vehicles FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public read access to bills" ON public.bills;
DROP POLICY IF EXISTS "Allow public write access to bills" ON public.bills;
CREATE POLICY "Allow public read access to bills" ON public.bills FOR SELECT USING (true);
CREATE POLICY "Allow public write access to bills" ON public.bills FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public read access to fuel_logs" ON public.fuel_logs;
DROP POLICY IF EXISTS "Allow public write access to fuel_logs" ON public.fuel_logs;
CREATE POLICY "Allow public read access to fuel_logs" ON public.fuel_logs FOR SELECT USING (true);
CREATE POLICY "Allow public write access to fuel_logs" ON public.fuel_logs FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public read access to driver_salaries" ON public.driver_salaries;
DROP POLICY IF EXISTS "Allow public write access to driver_salaries" ON public.driver_salaries;
CREATE POLICY "Allow public read access to driver_salaries" ON public.driver_salaries FOR SELECT USING (true);
CREATE POLICY "Allow public write access to driver_salaries" ON public.driver_salaries FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public read access to vehicle_services" ON public.vehicle_services;
DROP POLICY IF EXISTS "Allow public write access to vehicle_services" ON public.vehicle_services;
CREATE POLICY "Allow public read access to vehicle_services" ON public.vehicle_services FOR SELECT USING (true);
CREATE POLICY "Allow public write access to vehicle_services" ON public.vehicle_services FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public read access to app_settings" ON public.app_settings;
DROP POLICY IF EXISTS "Allow public write access to app_settings" ON public.app_settings;
CREATE POLICY "Allow public read access to app_settings" ON public.app_settings FOR SELECT USING (true);
CREATE POLICY "Allow public write access to app_settings" ON public.app_settings FOR ALL USING (true) WITH CHECK (true);

-- 11. SAFE REALTIME ACTIVATION
DO $$
BEGIN
    BEGIN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.vehicles;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.bills;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.fuel_logs;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.driver_salaries;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.vehicle_services;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
END $$;

-- 12. MIGRATIONS FOR EXISTING DATABASES
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS is_local_income BOOLEAN DEFAULT false;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS add_to_driver_salary BOOLEAN DEFAULT false;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS driver_name TEXT;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS driver_salary_amount NUMERIC(12,2) DEFAULT 0;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS driver_salary_status TEXT DEFAULT 'paid';
ALTER TABLE public.bills ALTER COLUMN customer_name DROP NOT NULL;
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS service_cost NUMERIC(12,2) DEFAULT 0;
ALTER TABLE public.driver_salaries ADD COLUMN IF NOT EXISTS driver_phone TEXT;
ALTER TABLE public.driver_salaries ADD COLUMN IF NOT EXISTS whatsapp_sent BOOLEAN DEFAULT false;
ALTER TABLE public.driver_salaries ADD COLUMN IF NOT EXISTS whatsapp_sent_at TIMESTAMPTZ;

-- 13. WEBSITE CUSTOMER BOOKINGS & PUSH SUBSCRIPTIONS TABLES
CREATE TABLE IF NOT EXISTS public.bookings (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    booking_number TEXT NOT NULL UNIQUE,
    source_website TEXT DEFAULT 'www.srimoorthytransport.in',
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    customer_email TEXT,
    pickup_location TEXT NOT NULL DEFAULT 'Kumbakonam',
    drop_location TEXT NOT NULL DEFAULT 'Pending Drop',
    pickup_date DATE DEFAULT CURRENT_DATE,
    pickup_time TEXT,
    service_type TEXT DEFAULT 'Household Shifting',
    vehicle_type TEXT DEFAULT 'Tata Ace',
    goods_description TEXT,
    estimated_amount NUMERIC(12,2) DEFAULT 0,
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'assigned', 'in_transit', 'completed', 'cancelled')),
    assigned_vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
    assigned_driver TEXT,
    converted_bill_id UUID REFERENCES public.bills(id) ON DELETE SET NULL,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    endpoint TEXT NOT NULL UNIQUE,
    keys JSONB NOT NULL,
    device_info TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.bookings DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions DISABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO anon, authenticated, service_role;`;

function copySupabaseSql() {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(SUPABASE_SCHEMA_SQL).then(() => {
            showToast('SQL Schema copied to clipboard! Paste in SQL Editor 📋', 'success');
            const btnText = document.getElementById('copySqlBtnText');
            if (btnText) {
                btnText.textContent = 'Copied to Clipboard! ✅';
                setTimeout(() => { btnText.textContent = 'Copy SQL Script (Schema)'; }, 3000);
            }
        }).catch(() => fallbackCopySql());
    } else {
        fallbackCopySql();
    }
}

function fallbackCopySql() {
    const textarea = document.createElement('textarea');
    textarea.value = SUPABASE_SCHEMA_SQL;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
    showToast('SQL Schema copied to clipboard! Paste in SQL Editor 📋', 'success');
}

function openSupabaseSqlEditor() {
    const url = (getStore(STORAGE_KEYS.supabaseUrl) || DEFAULT_SUPABASE_URL);
    const match = url.match(/https:\/\/([a-zA-Z0-9_-]+)\.supabase\.co/);
    const projId = match ? match[1] : 'gusrwwwoammurxzwywmy';
    const sqlUrl = `https://supabase.com/dashboard/project/${projId}/sql/new`;
    window.open(sqlUrl, '_blank');
    showToast('Opening SQL Editor in Supabase. Paste & click RUN! 🚀', 'info');
}

// ===== GPS TRACKING MODAL =====
function openGpsModal() {
    const modal = document.getElementById('gpsModal');
    if (modal) modal.classList.add('show');
}

function closeGpsModal() {
    const modal = document.getElementById('gpsModal');
    if (modal) modal.classList.remove('show');
}

// ===== INSTALL APP / APK MODAL & PWA PROMPT =====
let deferredInstallPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    console.log('[PWA] beforeinstallprompt event captured');

    const headerBtn = document.getElementById('installAppHeaderBtn');
    if (headerBtn) {
        headerBtn.style.display = 'inline-flex';
    }
    const ctaBtn = document.getElementById('nativePwaInstallBtn');
    if (ctaBtn) {
        ctaBtn.innerHTML = `
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <span>Tap to Install on This Device ⚡</span>`;
    }
});

window.addEventListener('appinstalled', () => {
    console.log('[PWA] App successfully installed!');
    deferredInstallPrompt = null;
    showToast('Sri Moorthy Fleet installed on device! 🎉', 'success');
    closeInstallModal();
});

function openInstallModal() {
    const modal = document.getElementById('installModal');
    if (modal) modal.classList.add('show');
}

function closeInstallModal() {
    const modal = document.getElementById('installModal');
    if (modal) modal.classList.remove('show');
}

function switchInstallTab(tab) {
    const mobileTab = document.getElementById('installTabMobile');
    const apkTab = document.getElementById('installTabApk');
    const mobileBtn = document.getElementById('tabInstallMobileBtn');
    const apkBtn = document.getElementById('tabInstallApkBtn');

    if (tab === 'mobile') {
        if (mobileTab) mobileTab.style.display = 'block';
        if (apkTab) apkTab.style.display = 'none';
        if (mobileBtn) mobileBtn.classList.add('active');
        if (apkBtn) apkBtn.classList.remove('active');
    } else {
        if (mobileTab) mobileTab.style.display = 'none';
        if (apkTab) apkTab.style.display = 'block';
        if (mobileBtn) mobileBtn.classList.remove('active');
        if (apkBtn) apkBtn.classList.add('active');
    }
}

function copyLocalServerUrl() {
    const urlText = document.getElementById('localServerUrl')?.textContent || 'https://mortgage-placed-utilization-flight.trycloudflare.com';
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(urlText).then(() => {
            showToast('URL copied to clipboard! Paste in mobile browser 📋', 'success');
        }).catch(() => {
            fallbackCopyText(urlText);
        });
    } else {
        fallbackCopyText(urlText);
    }
}

function fallbackCopyText(text) {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
    showToast('URL copied to clipboard! 📋', 'success');
}

function triggerNativeInstall() {
    if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        deferredInstallPrompt.userChoice.then((choiceResult) => {
            if (choiceResult.outcome === 'accepted') {
                showToast('Installing Sri Moorthy Fleet... 🚀', 'success');
            } else {
                showToast('Installation cancelled', 'info');
            }
            deferredInstallPrompt = null;
        });
    } else {
        showToast('To install: Open in Android Chrome and tap "Install app" / "Add to Home screen" 📲', 'info');
    }
}

// ==========================================================================
// WEBSITE BOOKINGS ENGINE (www.srimoorthytransport.in / Supabase Cloud)
// ==========================================================================

let websiteBookings = [];
let currentBookingsFilter = 'all';
let currentBookingsSearchQuery = '';
let knownBookingIds = new Set();
let isFirstBookingsLoad = true;
let activeModalBookingId = null;

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Play high-clarity 2-tone notification chime using Web Audio API
 */
function playBookingNotificationSound() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
            ctx.resume();
        }

        // Tone 1: 880 Hz (A5)
        const osc1 = ctx.createOscillator();
        const gain1 = ctx.createGain();
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(880, ctx.currentTime);
        gain1.gain.setValueAtTime(0, ctx.currentTime);
        gain1.gain.linearRampToValueAtTime(0.35, ctx.currentTime + 0.02);
        gain1.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
        osc1.connect(gain1);
        gain1.connect(ctx.destination);
        osc1.start(ctx.currentTime);
        osc1.stop(ctx.currentTime + 0.19);

        // Tone 2: 1320 Hz (E6)
        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(1320, ctx.currentTime + 0.14);
        gain2.gain.setValueAtTime(0, ctx.currentTime + 0.14);
        gain2.gain.linearRampToValueAtTime(0.4, ctx.currentTime + 0.17);
        gain2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.42);
        osc2.connect(gain2);
        gain2.connect(ctx.destination);
        osc2.start(ctx.currentTime + 0.14);
        osc2.stop(ctx.currentTime + 0.43);
    } catch (e) {
        console.warn('Audio chime notice:', e);
    }
}

/**
 * Initialize Website Bookings Engine
 */
function initWebsiteBookingsEngine() {
    // 1. Restore local cache for 0ms instant display
    try {
        const cached = localStorage.getItem('sm_website_bookings');
        if (cached) {
            websiteBookings = JSON.parse(cached);
            if (Array.isArray(websiteBookings)) {
                websiteBookings.forEach(b => {
                    if (b && b.id) knownBookingIds.add(b.id);
                });
                updateBookingsBadges();
                renderWebsiteBookings();
            }
        }
    } catch (e) {
        console.warn('Cached bookings restore notice:', e);
    }

    // 2. Fetch fresh bookings from cloud
    loadWebsiteBookings(false);

    // 3. Background periodic sync (every 6 seconds)
    setInterval(() => {
        loadWebsiteBookings(false);
    }, 6000);

    // 4. Tab visibility change & focus listener
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
            loadWebsiteBookings(false);
        }
    });
    window.addEventListener('focus', () => {
        loadWebsiteBookings(false);
    });
}

/**
 * Fetch bookings from Supabase Cloud
 */
async function loadWebsiteBookings(manual = false) {
    const spinIcon = document.getElementById('syncBookingsSpin');
    if (spinIcon && manual) spinIcon.classList.add('spinning');
    const fetchStartedMs = Date.now();

    try {
        let fetchedBookings = null;

        // Channel A: Active supabaseClient
        if (supabaseClient && isSupabaseConnected) {
            try {
                const { data, error } = await supabaseClient
                    .from('bookings')
                    .select('*')
                    .order('created_at', { ascending: false });
                if (!error && Array.isArray(data)) {
                    fetchedBookings = data;
                }
            } catch (supaErr) {
                console.warn('supabaseClient bookings fetch notice, using REST fallback:', supaErr);
            }
        }

        // Channel B: Direct Supabase REST API Fallback (Guaranteed zero-downtime)
        if (!fetchedBookings) {
            const endpoint = `${DEFAULT_SUPABASE_URL}/rest/v1/bookings?select=*&order=created_at.desc`;
            const resp = await fetchWithTimeout(endpoint, {
                headers: {
                    'apikey': DEFAULT_SUPABASE_KEY,
                    'Authorization': `Bearer ${DEFAULT_SUPABASE_KEY}`
                }
            }, 12000);
            if (resp.ok) {
                fetchedBookings = await resp.json();
            }
        }

        if (Array.isArray(fetchedBookings)) {
            // Preserve newly created local bookings & recent local status edits not yet reflected in cloud snapshot
            const localById = new Map((websiteBookings || []).filter(b => b && b.id).map(b => [b.id, b]));
            const reconciledCloud = fetchedBookings.map(cb => {
                if (!cb || !cb.id) return cb;
                const lb = localById.get(cb.id);
                if (!lb) return cb;
                const lbUpd = Date.parse(lb.updated_at || '') || 0;
                const cbUpd = Date.parse(cb.updated_at || '') || 0;
                if (lbUpd >= (fetchStartedMs - 90000) && lbUpd > cbUpd) {
                    return { ...cb, status: lb.status, updated_at: lb.updated_at };
                }
                return cb;
            });
            const fetchedIds = new Set(reconciledCloud.map(b => b && b.id).filter(Boolean));
            const recentLocal = (websiteBookings || []).filter(b => {
                if (!b || !b.id || fetchedIds.has(b.id)) return false;
                const t = Date.parse(b.created_at || b.updated_at || '') || 0;
                return t >= (fetchStartedMs - 90000);
            });
            const mergedBookings = [...recentLocal, ...reconciledCloud];

            // Detect brand-new incoming bookings
            const newArrivals = [];
            mergedBookings.forEach(b => {
                if (b && b.id && !knownBookingIds.has(b.id)) {
                    if (!isFirstBookingsLoad) {
                        newArrivals.push(b);
                    }
                    knownBookingIds.add(b.id);
                }
            });

            websiteBookings = mergedBookings;

            // Cache locally
            try {
                localStorage.setItem('sm_website_bookings', JSON.stringify(websiteBookings));
            } catch (_) {}

            // Trigger instant notification alert if new booking arrived
            if (newArrivals.length > 0) {
                playBookingNotificationSound();
                if (navigator.vibrate) {
                    try { navigator.vibrate([200, 100, 200]); } catch (_) {}
                }
                const latest = newArrivals[0];
                const custName = latest.customer_name || 'New Customer';
                const custPhone = latest.customer_phone || '';
                const pickup = latest.pickup_location || 'Pickup';
                const drop = latest.drop_location || 'Drop';
                showToast(`🚨 New Website Booking! ${custName} (${custPhone}) • ${pickup} ➔ ${drop}`, 'success', 8000);

                if ('Notification' in window && Notification.permission === 'granted') {
                    try {
                        new Notification(`🚨 New Booking: ${custName}`, {
                            body: `Phone: ${custPhone}\nRoute: ${pickup} ➔ ${drop}\nAmount: ₹${latest.estimated_amount || 0}`,
                            icon: 'logo.png?v=62'
                        });
                    } catch (_) {}
                }
            }

            updateBookingsBadges();
            renderWebsiteBookings();

            if (manual) {
                showToast(`Synced ${websiteBookings.length} website booking(s) from cloud! ☁️✅`, 'success');
            }
        }
    } catch (e) {
        console.error('loadWebsiteBookings error:', e);
        if (manual) {
            showToast('Unable to fetch bookings from cloud. Please check connection.', 'error');
        }
    } finally {
        isFirstBookingsLoad = false;
        if (spinIcon) spinIcon.classList.remove('spinning');
    }
}

/**
 * Update unread booking badges in bottom navigation, header, and sidebar
 */
function updateBookingsBadges() {
    const pendingCount = websiteBookings.filter(b => (b.status || 'pending').toLowerCase() === 'pending').length;

    // Bottom Navigation Badge
    const navBadge = document.getElementById('bottomNavBookingBadge');
    if (navBadge) {
        if (pendingCount > 0) {
            navBadge.textContent = pendingCount;
            navBadge.style.display = 'inline-flex';
        } else {
            navBadge.style.display = 'none';
        }
    }

    // Center FAB Notification Dot
    const fabDot = document.getElementById('fabBookingDot');
    if (fabDot) {
        fabDot.style.display = pendingCount > 0 ? 'block' : 'none';
    }

    // Header Bubble
    const headerBubble = document.getElementById('headerBookingBubble');
    if (headerBubble) {
        if (pendingCount > 0) {
            headerBubble.textContent = pendingCount;
            headerBubble.style.display = 'inline-flex';
        } else {
            headerBubble.style.display = 'none';
        }
    }

    // Sidebar Badge
    const sideBadge = document.getElementById('sidebarBookingBadge');
    if (sideBadge) {
        if (pendingCount > 0) {
            sideBadge.textContent = pendingCount;
            sideBadge.style.display = 'inline-flex';
        } else {
            sideBadge.style.display = 'none';
        }
    }
}

/**
 * Filter status pill handler
 */
function setBookingsFilter(filter, el) {
    currentBookingsFilter = filter;
    document.querySelectorAll('.bpf-pill').forEach(btn => btn.classList.remove('active'));
    if (el) el.classList.add('active');
    renderWebsiteBookings();
}

/**
 * Search input handler
 */
function handleBookingsSearch(query) {
    currentBookingsSearchQuery = (query || '').toLowerCase().trim();
    renderWebsiteBookings();
}

/**
 * Render Website Bookings feed
 */
function renderWebsiteBookings() {
    const container = document.getElementById('bookingsFeedContainer');
    if (!container) return;

    // Filter by status & search query
    let filtered = [...websiteBookings];

    if (currentBookingsFilter !== 'all') {
        filtered = filtered.filter(b => (b.status || 'pending').toLowerCase() === currentBookingsFilter);
    }

    if (currentBookingsSearchQuery) {
        filtered = filtered.filter(b => {
            const name = (b.customer_name || '').toLowerCase();
            const phone = (b.customer_phone || '').toLowerCase();
            const email = (b.customer_email || '').toLowerCase();
            const pickup = (b.pickup_location || '').toLowerCase();
            const drop = (b.drop_location || '').toLowerCase();
            const num = (b.booking_number || '').toLowerCase();
            const vehicle = (b.vehicle_type || '').toLowerCase();
            const goods = (b.goods_description || '').toLowerCase();
            return name.includes(currentBookingsSearchQuery) ||
                phone.includes(currentBookingsSearchQuery) ||
                email.includes(currentBookingsSearchQuery) ||
                pickup.includes(currentBookingsSearchQuery) ||
                drop.includes(currentBookingsSearchQuery) ||
                num.includes(currentBookingsSearchQuery) ||
                vehicle.includes(currentBookingsSearchQuery) ||
                goods.includes(currentBookingsSearchQuery);
        });
    }

    // Update Overview Stats
    const totalCount = websiteBookings.length;
    const pendingCount = websiteBookings.filter(b => (b.status || 'pending').toLowerCase() === 'pending').length;
    const confirmedCount = websiteBookings.filter(b => ['confirmed', 'assigned', 'in_transit'].includes((b.status || '').toLowerCase())).length;
    const completedCount = websiteBookings.filter(b => (b.status || '').toLowerCase() === 'completed').length;
    const totalRevenue = websiteBookings.reduce((sum, b) => sum + (Number(b.estimated_amount) || 0), 0);

    const elTotal = document.getElementById('webStatTotal');
    const elPending = document.getElementById('webStatPending');
    const elConfirmed = document.getElementById('webStatConfirmed');
    const elRevenue = document.getElementById('webStatRevenue');

    if (elTotal) elTotal.textContent = totalCount;
    if (elPending) elPending.textContent = pendingCount;
    if (elConfirmed) elConfirmed.textContent = confirmedCount;
    if (elRevenue) elRevenue.textContent = formatCurrency(totalRevenue);

    // Update pill counters
    const cpAll = document.getElementById('countPillAll');
    const cpPending = document.getElementById('countPillPending');
    const cpConfirmed = document.getElementById('countPillConfirmed');
    const cpCompleted = document.getElementById('countPillCompleted');

    if (cpAll) cpAll.textContent = totalCount;
    if (cpPending) cpPending.textContent = pendingCount;
    if (cpConfirmed) cpConfirmed.textContent = confirmedCount;
    if (cpCompleted) cpCompleted.textContent = completedCount;

    // If empty
    if (filtered.length === 0) {
        container.innerHTML = `
            <div class="bookings-empty-state">
                <div class="bookings-empty-icon">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M19 4H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                </div>
                <div class="bookings-empty-title">${currentBookingsSearchQuery || currentBookingsFilter !== 'all' ? 'No Matching Bookings' : 'No Website Bookings Yet'}</div>
                <p class="bookings-empty-desc">
                    ${currentBookingsSearchQuery || currentBookingsFilter !== 'all'
                        ? 'No bookings match your current search or status filter. Try clearing filters.'
                        : 'Customer bookings submitted through www.srimoorthytransport.in will automatically appear here in real time.'}
                </p>
                ${!currentBookingsSearchQuery && currentBookingsFilter === 'all' ? `
                    <div style="margin-top:16px;">
                        <button type="button" class="btn-primary-app" onclick="openManualBookingModal()">
                            <span>New Booking</span>
                        </button>
                    </div>
                ` : ''}
            </div>
        `;
        return;
    }

    // Render booking cards
    container.innerHTML = filtered.map(b => {
        const status = (b.status || 'pending').toLowerCase();
        const initial = (b.customer_name || 'C').charAt(0).toUpperCase();
        const phone = b.customer_phone || '';
        const cleanPhone = phone.replace(/[^0-9]/g, '');
        const timeFormatted = formatBookingDate(b.created_at);
        const pickupDateFormatted = b.pickup_date ? formatDate(b.pickup_date) : 'Today';
        const pickupTime = b.pickup_time || 'Anytime';
        const estAmount = Number(b.estimated_amount) || 0;

        // WhatsApp Chat Link
        const waText = encodeURIComponent(
            `Hello ${b.customer_name},\nThis is Sri Moorthy Transport regarding your booking #${b.booking_number} from ${b.pickup_location} to ${b.drop_location}. We have received your trip details!`
        );
        const waLink = `https://wa.me/91${cleanPhone}?text=${waText}`;

        return `
            <div class="booking-feed-card" id="card-${b.id}">
                <!-- Card Header -->
                <div class="bfc-header">
                    <div class="bfc-header-left">
                        <span class="bfc-ref-num">${escapeHtml(b.booking_number || 'SM-BK')}</span>
                        <span class="bfc-source-tag">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
                            Website Live Booking
                        </span>
                    </div>
                    <div class="bfc-header-right">
                        <span class="bfc-time-tag">${timeFormatted}</span>
                        <span class="bfc-status-badge status-${status}">${status}</span>
                    </div>
                </div>

                <!-- Customer Row with Big Green CALL CUSTOMER Button -->
                <div class="bfc-customer-row">
                    <div class="bfc-customer-left">
                        <div class="bfc-avatar">${initial}</div>
                        <div class="bfc-cust-meta">
                            <div class="bfc-customer-name">${escapeHtml(b.customer_name || 'Customer')}</div>
                            <a href="tel:${cleanPhone}" class="bfc-customer-phone-link" title="Tap to call ${escapeHtml(phone)}">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
                                <span>${escapeHtml(phone || 'No phone')}</span>
                            </a>
                            ${b.customer_email ? `<span class="bfc-customer-email">${escapeHtml(b.customer_email)}</span>` : ''}
                        </div>
                    </div>
                    <div class="bfc-customer-actions">
                        <a href="tel:${cleanPhone}" class="btn-call-customer" title="Call ${escapeHtml(b.customer_name || 'Customer')} directly on phone">
                            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
                            <span>Call Customer</span>
                        </a>
                    </div>
                </div>

                <!-- Trip Route Box (Origin -> Destination) -->
                <div class="bfc-route-box">
                    <div class="bfc-route-flow">
                        <div class="bfc-route-point">
                            <span class="bfc-point-dot origin"></span>
                            <div class="bfc-point-info">
                                <span class="bfc-point-label">Pickup Location (From)</span>
                                <span class="bfc-point-name">${escapeHtml(b.pickup_location || 'Kumbakonam')}</span>
                            </div>
                        </div>
                        <div class="bfc-route-arrow">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>
                        </div>
                        <div class="bfc-route-point">
                            <span class="bfc-point-dot dest"></span>
                            <div class="bfc-point-info">
                                <span class="bfc-point-label">Drop Location (To)</span>
                                <span class="bfc-point-name">${escapeHtml(b.drop_location || 'Pending')}</span>
                            </div>
                        </div>
                    </div>
                    <div class="bfc-schedule-box">
                        <span class="bfc-sched-date">📅 ${pickupDateFormatted}</span>
                        <span class="bfc-sched-time">⏰ ${escapeHtml(pickupTime)}</span>
                    </div>
                </div>

                <!-- Meta Strip (Vehicle, Service, Fare) -->
                <div class="bfc-meta-strip">
                    <span class="bfc-meta-chip">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>
                        ${escapeHtml(b.vehicle_type || 'Tata Ace')}
                    </span>
                    <span class="bfc-meta-chip">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>
                        ${escapeHtml(b.service_type || 'Household Shifting')}
                    </span>
                    ${estAmount > 0 ? `
                        <span class="bfc-meta-chip revenue">
                            ₹${estAmount.toLocaleString('en-IN')}
                        </span>
                    ` : ''}
                </div>

                <!-- Goods / Items description if provided -->
                ${b.goods_description ? `
                    <div class="bfc-goods-box">
                        <strong>📦 Cargo / Items:</strong> ${escapeHtml(b.goods_description)}
                    </div>
                ` : ''}

                <!-- Customer Notes if provided -->
                ${b.notes ? `
                    <div class="bfc-goods-box" style="background:rgba(245,158,11,0.06);border-color:rgba(245,158,11,0.35);">
                        <strong>📝 Customer Notes:</strong> ${escapeHtml(b.notes)}
                    </div>
                ` : ''}

                <!-- Card Footer Actions -->
                <div class="bfc-footer">
                    <div class="bfc-footer-left">
                        <label style="font-size:11.5px;font-weight:700;color:var(--text-muted);margin-right:4px;">Status:</label>
                        <select class="bfc-status-select" onchange="updateBookingStatus('${b.id}', this.value)">
                            <option value="pending" ${status === 'pending' ? 'selected' : ''}>⏳ Pending</option>
                            <option value="confirmed" ${status === 'confirmed' ? 'selected' : ''}>✅ Confirmed</option>
                            <option value="assigned" ${status === 'assigned' ? 'selected' : ''}>🚛 Assigned</option>
                            <option value="completed" ${status === 'completed' ? 'selected' : ''}>🎉 Completed</option>
                            <option value="cancelled" ${status === 'cancelled' ? 'selected' : ''}>❌ Cancelled</option>
                        </select>
                    </div>
                    <div class="bfc-footer-right">
                        <a href="${waLink}" target="_blank" rel="noopener noreferrer" class="btn-bfc-wa" title="Chat with customer on WhatsApp">
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0 0 12.04 2z"/></svg>
                            <span>WhatsApp</span>
                        </a>
                        <button type="button" class="btn-bfc-bill" onclick="convertBookingToBill('${b.id}')" title="Convert this booking into a Bill invoice">
                            <span>Create Bill</span>
                        </button>
                        <button type="button" class="btn-bfc-details" onclick="openBookingDetailModal('${b.id}')" title="View complete details">
                            Details
                        </button>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

/**
 * Format relative / short booking timestamp
 */
function formatBookingDate(isoString) {
    if (!isoString) return 'Recent';
    try {
        const d = new Date(isoString);
        if (isNaN(d.getTime())) return 'Recent';
        const now = new Date();
        const diffMs = now - d;
        const diffMin = Math.floor(diffMs / 60000);
        if (diffMin < 1) return 'Just now';
        if (diffMin < 60) return `${diffMin}m ago`;
        const diffHours = Math.floor(diffMin / 60);
        if (diffHours < 24) return `${diffHours}h ago`;
        return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    } catch (_) {
        return 'Recent';
    }
}

/**
 * Update booking status in Supabase Cloud
 */
async function updateBookingStatus(id, newStatus) {
    const booking = websiteBookings.find(b => b.id === id);
    if (!booking) return;

    const nowIso = new Date().toISOString();
    booking.status = newStatus;
    booking.updated_at = nowIso;
    try {
        localStorage.setItem('sm_website_bookings', JSON.stringify(websiteBookings));
    } catch (_) {}
    updateBookingsBadges();
    renderWebsiteBookings();

    try {
        if (supabaseClient && isSupabaseConnected) {
            await supabaseClient
                .from('bookings')
                .update({ status: newStatus, updated_at: nowIso })
                .eq('id', id);
        } else {
            await fetchWithTimeout(`${DEFAULT_SUPABASE_URL}/rest/v1/bookings?id=eq.${id}`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': DEFAULT_SUPABASE_KEY,
                    'Authorization': `Bearer ${DEFAULT_SUPABASE_KEY}`
                },
                body: JSON.stringify({ status: newStatus, updated_at: nowIso })
            }, 12000);
        }
        showToast(`Booking #${booking.booking_number} marked as ${newStatus}`, 'info');
    } catch (e) {
        console.error('updateBookingStatus error:', e);
        showToast('Status updated locally', 'info');
    }
}

/**
 * Convert a Website Booking directly into an official Bill (stays on Bookings page)
 */
function convertBookingToBill(id) {
    const booking = websiteBookings.find(b => b.id === id);
    if (!booking) {
        showToast('Booking not found', 'error');
        return;
    }

    openBillModal();
    activeConvertingBookingId = id;

    const nameInput = document.getElementById('customerName');
    const phoneInput = document.getElementById('customerPhone');
    const dateInput = document.getElementById('billDate');
    const goodsInput = document.getElementById('goodsDesc');
    const notesInput = document.getElementById('billNotes');
    const vehicleSelect = document.getElementById('billVehicle');

    if (nameInput) nameInput.value = booking.customer_name || '';
    if (phoneInput) phoneInput.value = booking.customer_phone || '';
    if (dateInput && booking.pickup_date) dateInput.value = booking.pickup_date;
    if (goodsInput) goodsInput.value = booking.goods_description || '';

    if (typeof setFromLocationValue === 'function') {
        setFromLocationValue(booking.pickup_location || 'Kumbakonam');
    }
    if (typeof setToLocationValue === 'function') {
        setToLocationValue(booking.drop_location || '');
    }

    if (vehicleSelect && booking.vehicle_type) {
        const vReq = booking.vehicle_type.toLowerCase();
        for (const opt of vehicleSelect.options) {
            if (opt.text.toLowerCase().includes(vReq) || opt.text.toLowerCase().includes('ace')) {
                vehicleSelect.value = opt.value;
                break;
            }
        }
    }

    const estAmt = Number(booking.estimated_amount) || 0;
    const firstRow = document.querySelector('#lineItems .line-item');
    if (firstRow) {
        const descSelect = firstRow.querySelector('.item-desc-select');
        const amtInput = firstRow.querySelector('.item-amount');
        if (descSelect) {
            descSelect.value = 'Transport Charge';
            if (typeof handleChargeSelectChange === 'function') handleChargeSelectChange(descSelect);
        }
        if (amtInput && estAmt > 0) {
            amtInput.value = estAmt;
        }
        if (typeof calculateBillTotal === 'function') calculateBillTotal();
    }

    if (notesInput) {
        const extra = [
            `Web Booking Ref: ${booking.booking_number}`,
            booking.service_type ? `Service: ${booking.service_type}` : '',
            booking.goods_description ? `Goods: ${booking.goods_description}` : '',
            booking.notes ? `Customer Notes: ${booking.notes}` : ''
        ].filter(Boolean).join(' | ');
        notesInput.value = extra;
    }

    showToast(`Pre-filled bill for ${booking.customer_name || 'customer'}`, 'info');
}

/**
 * Open Booking Detail Modal
 */
function openBookingDetailModal(id) {
    const booking = websiteBookings.find(b => b.id === id);
    if (!booking) return;

    activeModalBookingId = id;
    const modal = document.getElementById('bookingDetailModal');
    const title = document.getElementById('bdmTitle');
    const body = document.getElementById('bdmBody');
    if (!modal || !body) return;

    if (title) title.textContent = `Booking #${booking.booking_number || 'SM-BK'}`;

    const cleanPhone = (booking.customer_phone || '').replace(/[^0-9]/g, '');
    const waText = encodeURIComponent(
        `Hello ${booking.customer_name},\nThis is Sri Moorthy Transport regarding your booking #${booking.booking_number}!`
    );
    const waLink = `https://wa.me/91${cleanPhone}?text=${waText}`;

    body.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:18px;">
            <!-- Customer Call Banner -->
            <div style="background:linear-gradient(135deg, #ECFDF5 0%, #D1FAE5 100%);border:1.5px solid #6EE7B7;border-radius:14px;padding:16px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                <div style="display:flex;align-items:center;gap:12px;">
                    <div style="width:48px;height:48px;border-radius:50%;background:#10B981;color:#fff;display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:800;">
                        ${(booking.customer_name || 'C').charAt(0).toUpperCase()}
                    </div>
                    <div>
                        <div style="font-size:18px;font-weight:800;color:#065F46;">${escapeHtml(booking.customer_name || 'Customer')}</div>
                        <a href="tel:${cleanPhone}" style="color:#047857;font-weight:700;font-size:14px;text-decoration:none;">📞 ${escapeHtml(booking.customer_phone || '')}</a>
                    </div>
                </div>
                <div style="display:flex;gap:8px;align-items:center;">
                    <a href="tel:${cleanPhone}" class="btn-call-customer" style="padding:10px 18px;">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
                        <span>Call Customer</span>
                    </a>
                    <a href="${waLink}" target="_blank" class="btn-bfc-wa" style="padding:10px 16px;border-radius:12px;">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0 0 12.04 2z"/></svg>
                        <span>WhatsApp</span>
                    </a>
                </div>
            </div>

            <!-- Route and Timing Details -->
            <div style="background:var(--bg-hover,#F8FAFC);border:1px solid var(--border);border-radius:14px;padding:16px;">
                <div style="font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase;margin-bottom:10px;letter-spacing:0.5px;">Trip Routing</div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                    <div>
                        <div style="font-size:11px;color:#059669;font-weight:700;">🟢 PICKUP (FROM)</div>
                        <div style="font-size:15px;font-weight:800;color:var(--text-primary);margin-top:2px;">${escapeHtml(booking.pickup_location || '-')}</div>
                    </div>
                    <div>
                        <div style="font-size:11px;color:#DC2626;font-weight:700;">🔴 DROP (TO)</div>
                        <div style="font-size:15px;font-weight:800;color:var(--text-primary);margin-top:2px;">${escapeHtml(booking.drop_location || '-')}</div>
                    </div>
                </div>
                <div style="margin-top:14px;padding-top:12px;border-top:1px dashed var(--border);display:flex;gap:20px;flex-wrap:wrap;">
                    <div>
                        <span style="font-size:11px;color:var(--text-muted);">Pickup Date:</span>
                        <div style="font-size:13.5px;font-weight:700;color:var(--text-primary);">${booking.pickup_date ? formatDate(booking.pickup_date) : '-'}</div>
                    </div>
                    <div>
                        <span style="font-size:11px;color:var(--text-muted);">Preferred Time:</span>
                        <div style="font-size:13.5px;font-weight:700;color:#2563EB;">${escapeHtml(booking.pickup_time || 'Anytime')}</div>
                    </div>
                    <div>
                        <span style="font-size:11px;color:var(--text-muted);">Vehicle Type:</span>
                        <div style="font-size:13.5px;font-weight:700;color:var(--text-primary);">${escapeHtml(booking.vehicle_type || 'Tata Ace')}</div>
                    </div>
                    <div>
                        <span style="font-size:11px;color:var(--text-muted);">Estimated Fare:</span>
                        <div style="font-size:15px;font-weight:900;color:#059669;">₹${(Number(booking.estimated_amount) || 0).toLocaleString('en-IN')}</div>
                    </div>
                </div>
            </div>

            <!-- Cargo & Notes -->
            ${booking.goods_description ? `
                <div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:14px;">
                    <div style="font-size:11.5px;font-weight:700;color:var(--text-muted);text-transform:uppercase;margin-bottom:4px;">📦 Cargo / Items Description</div>
                    <div style="font-size:14px;color:var(--text-primary);line-height:1.5;">${escapeHtml(booking.goods_description)}</div>
                </div>
            ` : ''}

            ${booking.notes ? `
                <div style="background:rgba(245,158,11,0.06);border:1px solid rgba(245,158,11,0.3);border-radius:12px;padding:14px;">
                    <div style="font-size:11.5px;font-weight:700;color:#B45309;text-transform:uppercase;margin-bottom:4px;">📝 Special Customer Notes</div>
                    <div style="font-size:14px;color:var(--text-primary);line-height:1.5;">${escapeHtml(booking.notes)}</div>
                </div>
            ` : ''}

            <!-- Status Selector in Modal -->
            <div style="display:flex;align-items:center;gap:12px;">
                <label style="font-weight:700;font-size:13px;color:var(--text-primary);">Booking Status:</label>
                <select id="bdmStatusSelect" style="padding:8px 12px;border-radius:10px;border:1px solid var(--border);background:var(--card-bg);color:var(--text-primary);font-weight:700;">
                    <option value="pending" ${booking.status === 'pending' ? 'selected' : ''}>⏳ Pending</option>
                    <option value="confirmed" ${booking.status === 'confirmed' ? 'selected' : ''}>✅ Confirmed</option>
                    <option value="assigned" ${booking.status === 'assigned' ? 'selected' : ''}>🚛 Assigned</option>
                    <option value="completed" ${booking.status === 'completed' ? 'selected' : ''}>🎉 Completed</option>
                    <option value="cancelled" ${booking.status === 'cancelled' ? 'selected' : ''}>❌ Cancelled</option>
                </select>
                <button type="button" class="btn-secondary-app" onclick="saveModalStatusChange()" style="padding:7px 14px;font-weight:600;">Save Status</button>
            </div>
        </div>
    `;

    modal.classList.add('show');
}

function closeBookingDetailModal() {
    const modal = document.getElementById('bookingDetailModal');
    if (modal) modal.classList.remove('show');
    activeModalBookingId = null;
}

function saveModalStatusChange() {
    const select = document.getElementById('bdmStatusSelect');
    if (!select || !activeModalBookingId) return;
    updateBookingStatus(activeModalBookingId, select.value);
    closeBookingDetailModal();
}

function convertCurrentModalBookingToBill() {
    if (!activeModalBookingId) return;
    const id = activeModalBookingId;
    closeBookingDetailModal();
    convertBookingToBill(id);
}

async function deleteCurrentModalBooking() {
    if (!activeModalBookingId) return;
    const id = activeModalBookingId;
    closeBookingDetailModal();
    await deleteWebsiteBooking(id);
}

/**
 * Delete / Archive booking
 */
async function deleteWebsiteBooking(id) {
    const booking = websiteBookings.find(b => b.id === id);
    const ref = booking ? booking.booking_number : 'Booking';

    if (!confirm(`Are you sure you want to delete website booking #${ref}?`)) {
        return;
    }

    websiteBookings = websiteBookings.filter(b => b.id !== id);
    try {
        localStorage.setItem('sm_website_bookings', JSON.stringify(websiteBookings));
    } catch (_) {}

    updateBookingsBadges();
    renderWebsiteBookings();

    try {
        if (supabaseClient && isSupabaseConnected) {
            await supabaseClient.from('bookings').delete().eq('id', id);
        } else {
            await fetch(`${DEFAULT_SUPABASE_URL}/rest/v1/bookings?id=eq.${id}`, {
                method: 'DELETE',
                headers: {
                    'apikey': DEFAULT_SUPABASE_KEY,
                    'Authorization': `Bearer ${DEFAULT_SUPABASE_KEY}`
                }
            });
        }
        showToast(`Booking #${ref} removed`, 'info');
    } catch (e) {
        console.error('deleteWebsiteBooking error:', e);
        showToast('Booking deleted locally', 'info');
    }
}

/**
 * Reset / Refresh bookings from sidebar
 */
function promptResetBookings() {
    const choice = confirm(
        "Website Bookings Options:\n\n" +
        "Click 'OK' to clear local booking cache and re-fetch clean from cloud.\n" +
        "Click 'Cancel' to keep current bookings."
    );
    if (choice) {
        websiteBookings = [];
        knownBookingIds.clear();
        localStorage.removeItem('sm_website_bookings');
        updateBookingsBadges();
        renderWebsiteBookings();
        loadWebsiteBookings(true);
        showToast('Bookings cache reset. Fetching fresh cloud data...', 'info');
    }
}

function openManualBookingModal() {
    const modal = document.getElementById('manualBookingModal');
    const form = document.getElementById('manualBookingForm');
    if (!modal || !form) return;
    form.reset();
    const dateEl = document.getElementById('mbDate');
    if (dateEl) dateEl.value = new Date().toISOString().split('T')[0];
    const pickupEl = document.getElementById('mbPickup');
    if (pickupEl && !pickupEl.value) pickupEl.value = 'Kumbakonam';
    modal.classList.add('show');
}

function closeManualBookingModal() {
    const modal = document.getElementById('manualBookingModal');
    if (modal) modal.classList.remove('show');
}

async function saveManualBooking(event) {
    event.preventDefault();
    const customer_name = (document.getElementById('mbCustName')?.value || '').trim();
    const customer_phone = (document.getElementById('mbCustPhone')?.value || '').trim();
    const pickup_location = (document.getElementById('mbPickup')?.value || '').trim();
    const drop_location = (document.getElementById('mbDrop')?.value || '').trim();
    const pickup_date = document.getElementById('mbDate')?.value || new Date().toISOString().split('T')[0];
    const pickup_time = (document.getElementById('mbTime')?.value || 'Anytime').trim() || 'Anytime';
    const vehicle_type = document.getElementById('mbVehicle')?.value || 'Tata Ace';
    const estimated_amount = parseFloat(document.getElementById('mbAmount')?.value || '0') || 0;
    const goods_description = (document.getElementById('mbGoods')?.value || '').trim();

    if (!customer_name || !customer_phone || !pickup_location || !drop_location) {
        showToast('Please enter customer name, phone, pickup, and drop locations.', 'error');
        return;
    }

    const newBooking = {
        id: generateUUID(),
        booking_number: 'BK-' + Math.floor(100000 + Math.random() * 900000),
        source_website: 'App Entry',
        customer_name,
        customer_phone,
        pickup_location,
        drop_location,
        pickup_date,
        pickup_time,
        vehicle_type,
        estimated_amount,
        goods_description,
        service_type: 'Manual Entry',
        status: 'pending',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
    };

    knownBookingIds.add(newBooking.id);
    websiteBookings.unshift(newBooking);
    try {
        localStorage.setItem('sm_website_bookings', JSON.stringify(websiteBookings));
    } catch (_) {}

    updateBookingsBadges();
    renderWebsiteBookings();
    closeManualBookingModal();

    if (isSupabaseConnected) {
        const { error } = await supabaseUpsertTable('bookings', [newBooking]);
        if (error) {
            console.warn('Manual booking Supabase sync warning:', error);
            showToast(`Booking #${newBooking.booking_number} saved locally`, 'info');
            return;
        }
    }

    showToast(`Booking #${newBooking.booking_number} saved`, 'success');
}

window.openManualBookingModal = openManualBookingModal;
window.closeManualBookingModal = closeManualBookingModal;
window.saveManualBooking = saveManualBooking;
window.verifyAndRecoverSupabaseConnection = verifyAndRecoverSupabaseConnection;



