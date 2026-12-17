import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// Synthetic email domain: Supabase Auth requires an email identifier even
// for a username/password login. The customer never sees or uses this
// address — the customer portal login screen accepts only the username and
// translates it to this address client-side before calling
// signInWithPassword, deterministically, with no lookup round-trip.
const USERNAME_EMAIL_DOMAIN = "customers.local";
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;

// Lets a merchant create a username/password login for one of their
// customers (no email required from the customer) and link the new portal
// account to their merchant. Runs with the service-role key because it
// writes profiles/customer_profiles/customer_merchant_connections rows for
// a user_id the calling merchant does not own — no client-side RLS policy
// permits that, by design (see supabase/migrations for those tables).
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing Authorization header" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authedClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userError } = await authedClient.auth.getUser();
    if (userError || !userData?.user) return json({ error: "Unauthorized" }, 401);
    const merchantAuthId = userData.user.id;

    const supabase = createClient(supabaseUrl, serviceKey);

    const { data: merchantProfile, error: merchantError } = await supabase
      .from("merchant_profiles")
      .select("merchant_id, display_name, status")
      .eq("user_id", merchantAuthId)
      .maybeSingle();
    if (merchantError) throw merchantError;
    if (!merchantProfile) return json({ error: "Only merchants can create customer logins" }, 403);

    const body = await req.json().catch(() => ({}));
    const portalType = body.portalType ?? "usdt";
    if (portalType !== "usdt" && portalType !== "watches") return json({error:"Invalid portal type"},400);
    const watches = portalType === "watches";
    const rawUsername = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
    const phone = typeof body.phone === "string" && body.phone.trim() ? body.phone.trim() : null;
    // The merchant's own customer record id (tracker Customer.id, CUS-...)
    // this login belongs to. Stored on the connection so the database itself
    // knows which customer record the portal account is linked to.
    const merchantCustomerId = typeof body.customerId === "string" && body.customerId.trim()
      ? body.customerId.trim().slice(0, 128)
      : null;

    if (!USERNAME_RE.test(rawUsername)) {
      return json({ error: "Username must be 3-32 characters: lowercase letters, numbers, dots, dashes, or underscores" }, 400);
    }
    if (password.length < 8) return json({ error: "Password must be at least 8 characters" }, 400);
    if (!displayName) return json({ error: "Display name is required" }, 400);

    if (watches) {
      if (!merchantCustomerId || merchantProfile.status !== "active") return json({error:"Active merchant and linked customer required"},403);
      const {data: owner,error: ownerError}=await supabase.from("profiles").select("status, role").eq("user_id",merchantAuthId).single();
      if(ownerError || owner.status!=="approved" || owner.role==="driver") return json({error:"Approved merchant required"},403);
      const {count,error: memberError}=await supabase.from("merchant_profiles").select("user_id",{count:"exact",head:true}).eq("merchant_id",merchantProfile.merchant_id);
      if(memberError || count!==1) return json({error:"Watch access requires a single merchant operator"},409);
    }
    if (merchantCustomerId) {
      const { data: alreadyLinked } = await supabase
        .from("customer_merchant_connections")
        .select("customer_user_id")
        .eq("merchant_id", merchantProfile.merchant_id)
        .eq("merchant_customer_id", merchantCustomerId)
        .neq("status", "blocked")
        .limit(1)
        .maybeSingle();
      if (alreadyLinked) return json({ error: "This customer already has a portal login" }, 409);
    }

    const email = `${rawUsername}@${USERNAME_EMAIL_DOMAIN}`;

    const { data: created, error: createError } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { username: rawUsername, portal: "customer" },
    });
    if (createError) {
      const isDuplicate = /already.*registered|already exists/i.test(createError.message);
      return json({ error: isDuplicate ? "That username is already taken" : createError.message }, isDuplicate ? 409 : 500);
    }
    const newUserId = created.user.id;

    try {
      // Signup triggers may or may not have created these rows already
      // (handle_new_user -> profiles, on_auth_user_created -> customer_profiles),
      // so every write is an upsert rather than an insert that can collide.
      const { error: profileError } = await supabase
        .from("profiles")
        .upsert({ user_id: newUserId, email, role: "customer", status: "approved" }, { onConflict: "user_id" });
      if (profileError) throw profileError;

      const { error: customerProfileError } = await supabase
        .from("customer_profiles")
        .upsert({ user_id: newUserId, display_name: displayName, phone, status: "active" }, { onConflict: "user_id" });
      if (customerProfileError) throw customerProfileError;

      // "active" -- not "accepted" -- is the status value the order-placement
      // path actually recognizes (see CustomerOrdersPage's connections query
      // and the create_customer_order_request RPC, both of which filter on
      // status IN ('pending','active')). An "accepted" row is invisible to
      // both, silently blocking every "New Order" button for this customer.
      const connection: Record<string, unknown> = {
        customer_user_id: newUserId,
        merchant_id: merchantProfile.merchant_id,
        status: "active",
        nickname: displayName,
      };
      if (merchantCustomerId) connection.merchant_customer_id = merchantCustomerId;
      // The login name, so the merchant can see and search it (auth.users is
      // not readable from the merchant's session).
      connection.portal_username = rawUsername;
      let { error: connectionError } = await supabase
        .from("customer_merchant_connections")
        .upsert(connection, { onConflict: "customer_user_id,merchant_id" });
      // Database not migrated yet (no merchant_customer_id column): keep the
      // login working; the client still stores the link on its own record.
      if (!watches && connectionError && /merchant_customer_id|portal_username/.test(connectionError.message)) {
        delete connection.merchant_customer_id;
        delete connection.portal_username;
        ({ error: connectionError } = await supabase
          .from("customer_merchant_connections")
          .upsert(connection, { onConflict: "customer_user_id,merchant_id" }));
      }
      if (connectionError) throw connectionError;
      if (watches) {
        const {data: link,error: linkError}=await supabase.from("customer_merchant_connections")
          .select("id").eq("customer_user_id",newUserId).eq("merchant_id",merchantProfile.merchant_id)
          .eq("merchant_customer_id",merchantCustomerId).eq("status","active").single();
        if(linkError) throw linkError;
        const {error: grantError}=await supabase.from("watch_portal_logins").insert({
          customer_user_id:newUserId, connection_id:link.id, owner_id:merchantAuthId,
          merchant_id:merchantProfile.merchant_id, customer_key:merchantCustomerId,
        });
        if(grantError) throw new Error(grantError.code==="23505"?"This merchant already has a Luxury Watches login":"Could not authorize Luxury Watches login");
      }
    } catch (setupError) {
      // Without this the auth user survives a failed setup, and every retry
      // with the same username is rejected as "already taken". profiles
      // cascades with the auth user; customer_profiles has no FK, so it goes
      // explicitly.
      await supabase.from("customer_merchant_connections").delete().eq("customer_user_id",newUserId).eq("merchant_id",merchantProfile.merchant_id);
      await supabase.from("customer_profiles").delete().eq("user_id", newUserId);
      await supabase.auth.admin.deleteUser(newUserId).catch((cleanupError: unknown) => {
        console.error("admin-create-customer-login cleanup failed:", cleanupError);
      });
      throw setupError;
    }

    return json({ userId: newUserId, username: rawUsername, portalType, displayName, customerId: merchantCustomerId });
  } catch (err) {
    console.error("admin-create-customer-login error:", err);
    return json({ error: "Server error" }, 500);
  }
});
