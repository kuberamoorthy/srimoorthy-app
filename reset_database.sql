-- =============================================
-- SRI MOORTHY TRANSPORT - RESET DATABASE SCRIPT
-- Paste and run this in your Supabase SQL Editor:
-- https://supabase.com/dashboard/project/gusrwwwoammurxzwywmy/sql
-- =============================================

-- 1. DELETE ALL BILLS AND INVOICES
TRUNCATE TABLE public.bills CASCADE;

-- 2. DELETE ALL FUEL LOGS, DRIVER SALARIES & VEHICLE SERVICES
TRUNCATE TABLE public.fuel_logs CASCADE;
TRUNCATE TABLE public.driver_salaries CASCADE;
TRUNCATE TABLE public.vehicle_services CASCADE;

-- 3. DELETE ALL WEBSITE BOOKINGS
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'bookings') THEN
        TRUNCATE TABLE public.bookings CASCADE;
    END IF;
END $$;

-- 4. RESET VEHICLES TO DEFAULT FLEET
DELETE FROM public.vehicles WHERE number NOT IN ('TN68C6003', 'TN68W2419', 'TN82K1945');

INSERT INTO public.vehicles (name, number, type, color, status)
VALUES 
    ('TATA ACE', 'TN68C6003', 'TATA ACE', '#EF5226', 'active'),
    ('TATA ACE', 'TN68W2419', 'TATA ACE', '#3b82f6', 'active'),
    ('DOST+', 'TN82K1945', 'DOST+', '#10b981', 'active')
ON CONFLICT (number) DO NOTHING;

-- 5. RESET APP SETTINGS COUNTER
DELETE FROM public.app_settings WHERE key = 'bill_counter';

-- Verification Query:
SELECT 'bills count' AS table_name, count(*) FROM public.bills
UNION ALL
SELECT 'fuel_logs count', count(*) FROM public.fuel_logs
UNION ALL
SELECT 'driver_salaries count', count(*) FROM public.driver_salaries
UNION ALL
SELECT 'vehicle_services count', count(*) FROM public.vehicle_services
UNION ALL
SELECT 'vehicles count', count(*) FROM public.vehicles;
