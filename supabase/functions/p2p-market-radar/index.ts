import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

/**
 * Qatar P2P market radar with per-merchant intelligence.
 *
 * Both sides of the Binance P2P book are scanned:
 *   - side "sell": ads where a merchant sells USDT (tradeType BUY)
 *   - side "buy":  ads where a merchant buys USDT  (tradeType SELL)
 *
 * The top 15 merchants per side (lowest sell price / highest buy price) are
 * kept together with every ad they show on the first two result pages. Each
 * minute the ads are compared with the previous ad state. A falling stock on a
 * sell ad is recorded as an inferred sale; a falling stock on a buy ad as an
 * inferred purchase. Rising stock is recorded as a restock. These are stock
 * drain estimates, not Binance's private executed volume.
 *
 * Merchant profiles are refreshed every 10 minutes and provide completed
 * order counts (total and 30-day, split into buy/sell), completion rate,
 * release time, counterparties, registration age and the quantity listed in
 * all of the merchant's active sell and buy ads.
 *
 * Deploy with verify_jwt = false (see supabase/config.toml): pg_cron calls it
 * without a session, and the data is public Binance market data.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const BASE = "https://p2p.binance.com/bapi/c2c/v2/friendly/c2c";
const PROFILE_TTL_MS = 10 * 60 * 1000;
const ONLINE_WITHIN_SECONDS = 180;
const KEEP_OFFERS_DAYS = 30;
const KEEP_ROLLUPS_DAYS = 90;
const MAX_MERCHANTS = 15;
const PAGE_SIZE = 50;
const MAX_PAGES = 2;
const EVENT_QTY_THRESHOLD = 100;
const EVENT_PRICE_EPS = 0.0001;
const STALE_AD_MS = 10 * 60 * 1000;

type Any = any;
type Side = "sell" | "buy";

const SIDES: { side: Side; tradeType: "BUY" | "SELL" }[] = [
  { side: "sell", tradeType: "BUY" },
  { side: "buy", tradeType: "SELL" },
];

interface MarketConfig {
  fiat: string;
  asset: string;
}

const MARKETS: Record<string, MarketConfig> = {
  qatar: { fiat: "QAR", asset: "USDT" },
  egypt: { fiat: "EGP", asset: "USDT" },
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const round = (value: number, digits = 4) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const positiveDelta = (before: unknown, after: unknown): number => {
  const a = num(before);
  const b = num(after);
  if (a === null || b === null) return 0;
  return Math.max(0, b - a);
};

async function fetchAds(market: string, tradeType: "BUY" | "SELL"): Promise<Any[]> {
  const config = MARKETS[market] ?? MARKETS.qatar;
  const rows: Any[] = [];

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const res = await fetch(`${BASE}/adv/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        fiat: config.fiat,
        page,
        rows: PAGE_SIZE,
        tradeType,
        asset: config.asset,
        countries: [],
        proMerchantAds: false,
        shieldMerchantAds: false,
        publisherType: null,
        payTypes: [],
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error(`Binance ad search ${tradeType} page ${page}: ${res.status}`);
    const body = await res.json().catch(() => null);
    const data = Array.isArray(body?.data) ? body.data : [];
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
  }

  return rows;
}

interface AdState {
  advNo: string;
  price: number;
  available: number;
  min: number;
  max: number;
  methods: string[];
}

interface MerchantAgg {
  side: Side;
  userNo: string;
  nick: string;
  price: number;
  available: number;
  min: number;
  max: number;
  methods: string[];
  monthOrders: number;
  monthFinishRate: number | null;
  ads: AdState[];
}

function toAd(row: Any): AdState | null {
  const adv = row?.adv ?? {};
  const price = num(adv.price);
  const advNo = String(adv.advNo ?? "").trim();
  if (!advNo || price === null || price <= 0) return null;

  return {
    advNo,
    price,
    available: Math.max(0, num(adv.surplusAmount) ?? num(adv.tradableQuantity) ?? 0),
    min: Math.max(0, num(adv.minSingleTransAmount) ?? 0),
    max: Math.max(0, num(adv.maxSingleTransAmount) ?? 0),
    methods: Array.isArray(adv.tradeMethods)
      ? ([...new Set(
        adv.tradeMethods
          .map((m: Any) => String(m?.tradeMethodName || m?.identifier || ""))
          .filter((method: string): method is string => method.length > 0),
      )] as string[])
      : [],
  };
}

/**
 * One entry per merchant. A merchant can hold several ads; stock is additive,
 * min/max and payment methods are unioned, and the 30-day order count belongs
 * to the merchant (so the largest value wins, never the sum). The best price
 * is the lowest ask on the sell side and the highest bid on the buy side.
 */
function normaliseSide(rows: Any[], side: Side): MerchantAgg[] {
  const byMerchant = new Map<string, MerchantAgg>();

  for (const row of rows) {
    const advertiser = row?.advertiser ?? {};
    const ad = toAd(row);
    const userNo = String(advertiser.userNo ?? "").trim();
    if (!userNo || !ad) continue;

    const monthOrders = Math.max(0, num(advertiser.monthOrderCount) ?? 0);
    const monthFinishRate = num(advertiser.monthFinishRate);
    const previous = byMerchant.get(userNo);

    if (!previous) {
      byMerchant.set(userNo, {
        side,
        userNo,
        nick: String(advertiser.nickName ?? ""),
        price: ad.price,
        available: ad.available,
        min: ad.min,
        max: ad.max,
        methods: ad.methods,
        monthOrders,
        monthFinishRate,
        ads: [ad],
      });
      continue;
    }

    const better = side === "sell" ? ad.price < previous.price : ad.price > previous.price;
    byMerchant.set(userNo, {
      ...previous,
      nick: previous.nick || String(advertiser.nickName ?? ""),
      price: better ? ad.price : previous.price,
      available: previous.available + ad.available,
      min: previous.min > 0 && ad.min > 0 ? Math.min(previous.min, ad.min) : previous.min || ad.min,
      max: Math.max(previous.max, ad.max),
      methods: [...new Set([...previous.methods, ...ad.methods])],
      monthOrders: Math.max(previous.monthOrders, monthOrders),
      monthFinishRate: previous.monthFinishRate ?? monthFinishRate,
      ads: [...previous.ads, ad],
    });
  }

  return [...byMerchant.values()]
    .sort((a, b) =>
      (side === "sell" ? a.price - b.price : b.price - a.price) ||
      b.available - a.available ||
      a.nick.localeCompare(b.nick)
    )
    .slice(0, MAX_MERCHANTS)
    .map((merchant, index) => ({ ...merchant, rank: index + 1 }));
}

function summarize(offers: Any[], side: Side) {
  if (offers.length === 0) {
    return {
      best: null,
      rank3: null,
      rank4: null,
      rank5: null,
      median: null,
      top5Avg: null,
      depth: 0,
      spreadPct: null,
      merchantCount: 0,
    };
  }

  const prices = offers.map((offer) => offer.price).sort((a, b) => a - b);
  const middle = Math.floor(prices.length / 2);
  const median = prices.length % 2 === 1
    ? prices[middle]
    : (prices[middle - 1] + prices[middle]) / 2;
  const best = side === "sell" ? prices[0] : prices[prices.length - 1];
  const worst = side === "sell" ? prices[prices.length - 1] : prices[0];
  const ranked = side === "sell" ? prices : [...prices].reverse();
  const top5 = ranked.slice(0, 5);

  return {
    best: round(best),
    rank3: ranked[2] !== undefined ? round(ranked[2]) : null,
    rank4: ranked[3] !== undefined ? round(ranked[3]) : null,
    rank5: ranked[4] !== undefined ? round(ranked[4]) : null,
    median: round(median),
    top5Avg: round(top5.reduce((sum, price) => sum + price, 0) / top5.length),
    depth: offers.reduce((sum, offer) => sum + Math.max(0, offer.available), 0),
    spreadPct: best > 0 ? round((Math.abs(best - worst) / best) * 100) : null,
    merchantCount: offers.length,
  };
}

async function fetchProfile(userNo: string): Promise<Any | null> {
  try {
    const res = await fetch(`${BASE}/user/profile-and-ads-list?userNo=${encodeURIComponent(userNo)}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    const detail = body?.data?.userDetailVo;
    if (!detail) return null;
    return {
      detail,
      sellList: Array.isArray(body?.data?.sellList) ? body.data.sellList : [],
      buyList: Array.isArray(body?.data?.buyList) ? body.data.buyList : [],
    };
  } catch {
    return null;
  }
}

function sumListing(rows: Any[]): number {
  return rows.reduce((sum, row) => {
    const adv = row?.adv ?? row ?? {};
    return sum + Math.max(0, num(adv.surplusAmount) ?? num(adv.tradableQuantity) ?? 0);
  }, 0);
}

function toProfile(userNo: string, profile: Any) {
  const detail = profile?.detail ?? {};
  const stats = detail?.userStatsRet ?? {};
  const activeSeconds = num(detail?.activeTimeInSecond);
  const lastActive = num(detail?.lastActiveTime);
  const releaseSeconds = num(stats.avgReleaseTimeOfLatest30day);
  const registerDays = num(detail?.registerDays) ?? num(stats.registerDays);
  const sellList = Array.isArray(profile?.sellList) ? profile.sellList : [];
  const buyList = Array.isArray(profile?.buyList) ? profile.buyList : [];

  return {
    user_no: userNo,
    nick: String(detail?.nickName ?? ""),
    online: activeSeconds !== null && activeSeconds <= ONLINE_WITHIN_SECONDS,
    active_seconds: activeSeconds,
    last_active_at: lastActive && lastActive > 0 ? new Date(lastActive).toISOString() : null,
    total_orders: num(stats.completedOrderNum ?? detail?.orderCount),
    sell_orders: num(stats.completedSellOrderNum),
    buy_orders: num(stats.completedBuyOrderNum),
    month_orders: num(stats.completedOrderNumOfLatest30day ?? detail?.monthOrderCount),
    month_sell_orders: num(stats.completedSellOrderNumOfLatest30day),
    month_buy_orders: num(stats.completedBuyOrderNumOfLatest30day),
    finish_rate_30d: num(stats.finishRateLatest30day ?? detail?.monthFinishRate),
    avg_release_minutes: releaseSeconds !== null ? round(releaseSeconds / 60, 2) : null,
    register_days: registerDays,
    counterparties: num(stats.counterpartyCount),
    sell_listing_qty: round(sumListing(sellList), 2),
    buy_listing_qty: round(sumListing(buyList), 2),
    sell_ad_count: sellList.length,
    buy_ad_count: buyList.length,
    updated_at: new Date().toISOString(),
  };
}

function dohaDay(): string {
  // en-CA produces YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Qatar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function profileDelta(before: Any | undefined, after: Any) {
  if (!before) return { sell: 0, buy: 0 };
  return {
    sell: positiveDelta(before.month_sell_orders, after.month_sell_orders),
    buy: positiveDelta(before.month_buy_orders, after.month_buy_orders),
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const body = await req.json().catch(() => ({}));
    const market = String(body?.market ?? "qatar").toLowerCase();
    if (!MARKETS[market]) return json({ ok: false, error: "Unknown market" }, 400);

    const db = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } },
    );

    const rawBySide: Record<Side, Any[]> = {
      sell: await fetchAds(market, "BUY"),
      buy: await fetchAds(market, "SELL"),
    };
    const merchantsBySide: Record<Side, Any[]> = {
      sell: normaliseSide(rawBySide.sell, "sell"),
      buy: normaliseSide(rawBySide.buy, "buy"),
    };
    if (merchantsBySide.sell.length === 0 && merchantsBySide.buy.length === 0) {
      return json({ ok: false, error: "Binance returned no ads" }, 502);
    }

    const sellSummary = summarize(merchantsBySide.sell, "sell");
    const buySummary = summarize(merchantsBySide.buy, "buy");

    const topUserNos = [...new Set(
      [...merchantsBySide.sell, ...merchantsBySide.buy].map((merchant) => merchant.userNo),
    )];

    // Reuse profile rows younger than 10 minutes; refresh the rest in parallel.
    const { data: cachedProfiles } = await db
      .from("p2p_radar_profiles")
      .select("*")
      .in("user_no", topUserNos);
    const cached = new Map<string, Any>((cachedProfiles ?? []).map((profile: Any) => [profile.user_no, profile]));
    const nowMs = Date.now();
    const stale = topUserNos.filter((userNo) => {
      const profile = cached.get(userNo);
      return !profile?.updated_at || nowMs - new Date(profile.updated_at).getTime() > PROFILE_TTL_MS;
    });

    const fetched = await Promise.allSettled(stale.map((userNo) => fetchProfile(userNo)));
    const profileRows: Any[] = [];
    const orderDeltas = new Map<string, { sell: number; buy: number }>();
    const onlineTransitions: { userNo: string; online: boolean }[] = [];
    stale.forEach((userNo, index) => {
      const result = fetched[index];
      if (result.status !== "fulfilled" || !result.value) return;
      const previous = cached.get(userNo);
      const profile = toProfile(userNo, result.value);
      profileRows.push(profile);
      orderDeltas.set(userNo, profileDelta(previous, profile));
      if (previous && previous.online !== null && previous.online !== undefined && previous.online !== profile.online) {
        onlineTransitions.push({ userNo, online: profile.online });
      }
    });
    if (profileRows.length > 0) {
      const { error: profileError } = await db
        .from("p2p_radar_profiles")
        .upsert(profileRows, { onConflict: "user_no" });
      if (profileError) console.error("profile upsert failed", profileError.message);
      for (const profile of profileRows) cached.set(profile.user_no, profile);
    }

    // Previous ad state for the merchants on the radar. Inactive rows are kept
    // as history but never used as a flow baseline.
    const { data: previousStates } = await db
      .from("p2p_radar_merchant_ads")
      .select("*")
      .eq("market", market)
      .in("user_no", topUserNos)
      .eq("active", true);
    const previousByAd = new Map<string, Any>(
      (previousStates ?? []).map((state: Any) => [`${state.side}:${state.adv_no}`, state]),
    );

    const { data: baselineRow } = await db
      .from("p2p_radar_merchant_ads")
      .select("adv_no")
      .eq("market", market)
      .limit(1)
      .maybeSingle();
    const hasBaseline = Boolean(baselineRow);

    const nowIso = new Date().toISOString();
    const hour = new Date();
    hour.setUTCMinutes(0, 0, 0);
    const hourIso = hour.toISOString();
    const day = dohaDay();

    const events: Any[] = [];
    const adRows: Any[] = [];
    const flows = new Map<string, { sold: number; bought: number; restocked: number }>();

    for (const side of SIDES.map((item) => item.side)) {
      for (const merchant of merchantsBySide[side]) {
        const flow = { sold: 0, bought: 0, restocked: 0 };
        flows.set(`${side}:${merchant.userNo}`, flow);

        for (const ad of merchant.ads) {
          const key = `${side}:${ad.advNo}`;
          const previous = previousByAd.get(key);
          const changed = previous
            ? Math.abs(Number(previous.price) - ad.price) > EVENT_PRICE_EPS ||
              Math.abs(Number(previous.available) - ad.available) > 0.01
            : true;

          if (previous && hasBaseline) {
            const delta = ad.available - Number(previous.available);
            if (delta < -0.01) {
              const qty = Math.abs(delta);
              if (side === "sell") flow.sold += qty;
              else flow.bought += qty;
              if (qty >= EVENT_QTY_THRESHOLD) {
                events.push({
                  market, user_no: merchant.userNo, side, adv_no: ad.advNo,
                  event_type: "stock_drain", price: ad.price, available: ad.available, delta_qty: round(qty, 2),
                });
              }
            } else if (delta > 0.01) {
              flow.restocked += delta;
              if (delta >= EVENT_QTY_THRESHOLD) {
                events.push({
                  market, user_no: merchant.userNo, side, adv_no: ad.advNo,
                  event_type: "restock", price: ad.price, available: ad.available, delta_qty: round(delta, 2),
                });
              }
            }

            const priceDelta = ad.price - Number(previous.price);
            if (Math.abs(priceDelta) > EVENT_PRICE_EPS) {
              events.push({
                market, user_no: merchant.userNo, side, adv_no: ad.advNo,
                event_type: priceDelta > 0 ? "price_up" : "price_down",
                price: ad.price, available: ad.available, delta_qty: round(priceDelta, 4),
              });
            }
          } else if (hasBaseline) {
            events.push({
              market, user_no: merchant.userNo, side, adv_no: ad.advNo,
              event_type: "new_ad", price: ad.price, available: ad.available, delta_qty: null,
            });
          }

          adRows.push({
            market,
            side,
            adv_no: ad.advNo,
            user_no: merchant.userNo,
            nick: merchant.nick,
            price: ad.price,
            available: ad.available,
            min_amount: ad.min,
            max_amount: ad.max,
            methods: ad.methods,
            last_seen: nowIso,
            active: true,
            last_changed_at: changed ? nowIso : previous?.last_changed_at ?? nowIso,
          });
        }
      }
    }

    // Ads no longer visible for 10 minutes are marked inactive. The removal is
    // an event, but never counted as sold or bought stock.
    const staleCutoff = new Date(Date.now() - STALE_AD_MS).toISOString();
    const { data: staleAds } = await db
      .from("p2p_radar_merchant_ads")
      .select("adv_no, user_no, side")
      .eq("market", market)
      .eq("active", true)
      .lt("last_seen", staleCutoff);
    if (staleAds && staleAds.length > 0) {
      for (const ad of staleAds) {
        events.push({
          market, user_no: ad.user_no, side: ad.side, adv_no: ad.adv_no,
          event_type: "removed_ad", price: null, available: null, delta_qty: null,
        });
      }
      await db.from("p2p_radar_merchant_ads")
        .update({ active: false })
        .eq("market", market)
        .lt("last_seen", staleCutoff);
    }

    // Online/offline transitions come from the 10-minute profile refresh.
    for (const transition of onlineTransitions) {
      events.push({
        market, user_no: transition.userNo, side: "both", adv_no: null,
        event_type: transition.online ? "online" : "offline",
        price: null, available: null, delta_qty: null,
      });
    }

    if (adRows.length > 0) {
      const { error: adError } = await db
        .from("p2p_radar_merchant_ads")
        .upsert(adRows, { onConflict: "market,side,adv_no" });
      if (adError) throw new Error(adError.message);
    }

    if (events.length > 0) {
      const { error: eventError } = await db
        .from("p2p_radar_merchant_events")
        .insert(events.slice(0, 500));
      if (eventError) console.error("merchant event insert failed", eventError.message);
    }

    const { data: scan, error: scanError } = await db
      .from("p2p_radar_scans")
      .insert({
        market,
        lowest: sellSummary.best,
        rank3: sellSummary.rank3,
        rank4: sellSummary.rank4,
        rank5: sellSummary.rank5,
        median: sellSummary.median,
        top5_avg: sellSummary.top5Avg,
        depth: sellSummary.depth,
        spread_pct: sellSummary.spreadPct,
        merchant_count: sellSummary.merchantCount,
        buy_highest: buySummary.best,
        buy_top5_avg: buySummary.top5Avg,
        buy_depth: buySummary.depth,
        buy_spread_pct: buySummary.spreadPct,
        buy_merchant_count: buySummary.merchantCount,
        inferred_sold_qty: round([...flows.values()].reduce((sum, flow) => sum + flow.sold, 0), 2),
        inferred_bought_qty: round([...flows.values()].reduce((sum, flow) => sum + flow.bought, 0), 2),
      })
      .select("id, scanned_at")
      .single();
    if (scanError || !scan) throw new Error(scanError?.message ?? "scan insert failed");

    const offerRows: Any[] = [];
    for (const side of SIDES.map((item) => item.side)) {
      for (const merchant of merchantsBySide[side]) {
        const profile = cached.get(merchant.userNo) ?? {};
        const flow = flows.get(`${side}:${merchant.userNo}`) ?? { sold: 0, bought: 0, restocked: 0 };
        const delta = orderDeltas.get(merchant.userNo) ?? { sell: 0, buy: 0 };
        offerRows.push({
          scan_id: scan.id,
          market,
          scanned_at: scan.scanned_at,
          side,
          rank: merchant.rank,
          user_no: merchant.userNo,
          adv_no: merchant.ads[0]?.advNo ?? "",
          nick: merchant.nick,
          price: merchant.price,
          available: round(merchant.available, 2),
          min_amount: merchant.min,
          max_amount: merchant.max,
          methods: merchant.methods,
          ads_count: merchant.ads.length,
          inferred_qty: round(side === "sell" ? flow.sold : flow.bought, 2),
          restocked_qty: round(flow.restocked, 2),
          month_orders: merchant.monthOrders,
          month_finish_rate: merchant.monthFinishRate,
          online: profile.online ?? null,
          active_seconds: profile.active_seconds ?? null,
          last_active_at: profile.last_active_at ?? null,
          total_orders: profile.total_orders ?? null,
          sell_orders: profile.sell_orders ?? null,
          buy_orders: profile.buy_orders ?? null,
          month_sell_orders: profile.month_sell_orders ?? null,
          month_buy_orders: profile.month_buy_orders ?? null,
          finish_rate_30d: profile.finish_rate_30d ?? null,
          avg_release_minutes: profile.avg_release_minutes ?? null,
          register_days: profile.register_days ?? null,
          counterparties: profile.counterparties ?? null,
          profile_updated_at: profile.updated_at ?? null,
        });

        const { error: flowError } = await db.rpc("p2p_radar_record_merchant_flow", {
          p_market: market,
          p_user_no: merchant.userNo,
          p_side: side,
          p_hour: hourIso,
          p_day: day,
          p_price: merchant.price,
          p_stock: round(merchant.available, 2),
          p_rank: merchant.rank,
          p_ads: merchant.ads.length,
          p_online: Boolean(profile.online),
          p_sold: round(side === "sell" ? flow.sold : 0, 2),
          p_bought: round(side === "buy" ? flow.bought : 0, 2),
          p_restocked: round(flow.restocked, 2),
          p_sell_order_delta: delta.sell,
          p_buy_order_delta: delta.buy,
          p_ts: nowIso,
        });
        if (flowError) console.error("merchant flow rpc failed", merchant.userNo, flowError.message);
      }
    }

    const { error: offersError } = await db.from("p2p_radar_offers").insert(offerRows);
    if (offersError) throw new Error(offersError.message);

    // Hourly market rollup: one row per hour, overwritten with the latest scan.
    await db.from("p2p_radar_hourly").upsert({
      market,
      hour: hourIso,
      lowest: sellSummary.best,
      rank3: sellSummary.rank3,
      rank4: sellSummary.rank4,
      rank5: sellSummary.rank5,
      median: sellSummary.median,
      top5_avg: sellSummary.top5Avg,
      depth: sellSummary.depth,
      spread_pct: sellSummary.spreadPct,
      merchant_count: sellSummary.merchantCount,
      buy_highest: buySummary.best,
      buy_top5_avg: buySummary.top5Avg,
      buy_depth: buySummary.depth,
      buy_spread_pct: buySummary.spreadPct,
      buy_merchant_count: buySummary.merchantCount,
      samples: 1,
      updated_at: nowIso,
    }, { onConflict: "market,hour" });

    // Legacy sell-side daily rollup, preserving the day's min/max price.
    const { data: dailyRows } = await db
      .from("p2p_radar_merchant_daily")
      .select("user_no, min_price, max_price")
      .eq("market", market)
      .eq("day", day);
    const dailyByUser = new Map<string, Any>((dailyRows ?? []).map((row: Any) => [row.user_no, row]));
    const daily = merchantsBySide.sell.map((merchant) => {
      const previous = dailyByUser.get(merchant.userNo);
      return {
        market,
        user_no: merchant.userNo,
        day,
        nick: merchant.nick,
        last_price: merchant.price,
        last_available: round(merchant.available, 2),
        min_price: previous?.min_price != null ? Math.min(Number(previous.min_price), merchant.price) : merchant.price,
        max_price: previous?.max_price != null ? Math.max(Number(previous.max_price), merchant.price) : merchant.price,
        month_orders: merchant.monthOrders,
        total_orders: cached.get(merchant.userNo)?.total_orders ?? null,
        scanned_at: scan.scanned_at,
      };
    });
    if (daily.length > 0) {
      await db.from("p2p_radar_merchant_daily").upsert(daily, { onConflict: "market,user_no,day" });
    }

    // Retention: raw offers 30 days, rollups 90 days.
    const offerCutoff = new Date(Date.now() - KEEP_OFFERS_DAYS * 86_400_000).toISOString();
    const rollupCutoff = new Date(Date.now() - KEEP_ROLLUPS_DAYS * 86_400_000).toISOString();
    await db.from("p2p_radar_offers").delete().lt("scanned_at", offerCutoff);
    await db.from("p2p_radar_scans").delete().lt("scanned_at", rollupCutoff);
    await db.from("p2p_radar_hourly").delete().lt("hour", rollupCutoff);
    await db.from("p2p_radar_merchant_daily").delete().lt("day", rollupCutoff.slice(0, 10));
    await db.rpc("p2p_radar_prune_merchant_intelligence");

    return json({
      ok: true,
      market,
      scannedAt: scan.scanned_at,
      sell: { summary: sellSummary, merchants: merchantsBySide.sell.length, ads: merchantsBySide.sell.reduce((sum, m) => sum + m.ads.length, 0) },
      buy: { summary: buySummary, merchants: merchantsBySide.buy.length, ads: merchantsBySide.buy.reduce((sum, m) => sum + m.ads.length, 0) },
      inferredSold: round([...flows.values()].reduce((sum, flow) => sum + flow.sold, 0), 2),
      inferredBought: round([...flows.values()].reduce((sum, flow) => sum + flow.bought, 0), 2),
      profilesRefreshed: profileRows.length,
      events: events.length,
      hasBaseline,
    });
  } catch (error) {
    console.error("p2p-market-radar failed", error);
    return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500);
  }
});
