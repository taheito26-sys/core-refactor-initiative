CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE TYPE public.app_role AS ENUM ('admin', 'user');
CREATE TABLE public.user_roles (user_id uuid, role app_role);
CREATE FUNCTION public.has_role(_user_id uuid, _role app_role) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role) $$;
CREATE TABLE public.merchant_profiles (user_id uuid, merchant_id text);
CREATE TABLE public.merchant_relationships (id uuid PRIMARY KEY, merchant_a_id text, merchant_b_id text);
CREATE TABLE public.merchant_deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), relationship_id uuid NOT NULL, deal_type text NOT NULL DEFAULT 'profit_share',
  title text NOT NULL DEFAULT '', amount numeric NOT NULL DEFAULT 0, currency text NOT NULL DEFAULT 'USDT', status text NOT NULL DEFAULT 'pending',
  created_by uuid NOT NULL, notes text, metadata jsonb, realized_pnl numeric NOT NULL DEFAULT 0, settlement_cadence text,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
CREATE FUNCTION public.current_merchant_id() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT merchant_id FROM public.merchant_profiles WHERE user_id = auth.uid() $$;
CREATE FUNCTION public.is_relationship_member(_relationship_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.merchant_relationships r WHERE r.id = _relationship_id AND current_merchant_id() IN (r.merchant_a_id, r.merchant_b_id)) $$;
DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
