-- This script generates 10 million user records efficiently
-- Using generate_series for maximum performance

-- First, let's make sure we're starting fresh
TRUNCATE TABLE users RESTART IDENTITY CASCADE;

-- Insert 10 million records
INSERT INTO users (
    name, 
    email, 
    signup_date, 
    country_code, 
    subscription_tier, 
    lifetime_value
)
SELECT 
    -- Generate names
    'User_' || generate_series || '_' || md5(random()::text) as name,
    
    -- Generate unique emails
    'user_' || generate_series || '_' || substr(md5(random()::text), 1, 8) || '@example.com' as email,
    
    -- Random signup dates over the last 3 years
    NOW() - (random() * interval '3 years') as signup_date,
    
    -- Realistic country distribution
    CASE 
        WHEN random() < 0.35 THEN 'US'
        WHEN random() < 0.55 THEN 'GB'
        WHEN random() < 0.70 THEN 'CA'
        WHEN random() < 0.80 THEN 'AU'
        WHEN random() < 0.88 THEN 'DE'
        WHEN random() < 0.94 THEN 'FR'
        WHEN random() < 0.98 THEN 'IN'
        ELSE 'JP'
    END as country_code,
    
    -- Subscription tier distribution
    CASE 
        WHEN random() < 0.60 THEN 'free'
        WHEN random() < 0.80 THEN 'basic'
        WHEN random() < 0.95 THEN 'premium'
        ELSE 'enterprise'
    END as subscription_tier,
    
    -- Random lifetime value (0 to 10000)
    ROUND((random() * 10000)::numeric, 2) as lifetime_value
    
FROM generate_series(1, 10000000);

-- Show progress
SELECT '10 million records inserted successfully!' as message;

-- Verify the count
SELECT COUNT(*) as total_users FROM users;

-- Show sample data
SELECT * FROM users LIMIT 5;