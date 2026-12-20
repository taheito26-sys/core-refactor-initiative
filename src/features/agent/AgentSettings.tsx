import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { useT } from "@/lib/i18n";

type Panel = {
  writes: boolean;
  token: null | { expires: string; write: boolean };
  requests: null | Array<{
    id: string;
    expires: string;
    preview: Record<string, unknown>;
  }>;
  audit: null | Array<{
    at: string;
    endpoint: string;
    scope: string;
    reference: string | null;
    status: number;
    request_key: string | null;
  }>;
};
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
async function owner(p: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(
    "raseed_agent_owner" as never,
    { p } as never,
  );
  if (error || !data) throw new Error("Unavailable");
  return data as Panel;
}
export function AgentSettings() {
  const t = useT();
  const L = (en: string, ar: string) => (t.isRTL ? ar : en);
  const [panel, setPanel] = useState<Panel>();
  const [raw, setRaw] = useState("");
  const [write, setWrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    owner({ op: "list" })
      .then((p) => {
        if (active) setPanel(p);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!raw) return;
    const timer = setTimeout(() => setRaw(""), 60000);
    return () => clearTimeout(timer);
  }, [raw]);
  async function run(op: string, id?: string) {
    if (busy) return;
    if (
      op === "apply" &&
      !window.confirm(
        L(
          "Apply the displayed change to your actual orders? Save any open edits first. Refresh all tracker tabs afterwards.",
          "تطبيق التغيير على طلباتك الفعلية؟ احفظ تعديلاتك أولاً ثم أعد تحميل جميع الصفحات.",
        ),
      )
    )
      return;
    if (
      op === "rotate" &&
      panel?.token &&
      !window.confirm(
        L(
          "Immediately invalidate the current token and pending requests?",
          "إلغاء الرمز الحالي والطلبات المعلقة فوراً؟",
        ),
      )
    )
      return;
    setRaw("");
    setBusy(true);
    setFailed(false);
    try {
      if (op === "rotate") {
        const token = "rsd_" + hex(crypto.getRandomValues(new Uint8Array(32)));
        const digest = hex(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(token),
            ),
          ),
        );
        setPanel(await owner({ op, digest, write }));
        setRaw(token);
        setWrite(false);
      } else {
        setPanel(await owner({ op, id }));
        if (op === "apply") window.location.reload();
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  if (!panel) return null;
  return (
    <Card className="glass min-w-0">
      <CardHeader>
        <CardTitle className="text-sm">
          {L("API & Integrations · Cosmo", "واجهة الربط · كوزمو")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p>
          {!panel.token
            ? L("No active token", "لا يوجد رمز فعال")
            : (panel.token.write
                ? L("Read and request approval", "قراءة وطلب موافقة")
                : L("Read only", "قراءة فقط")) +
              " · " +
              L("Expires ", "ينتهي ") +
              new Date(panel.token.expires).toLocaleString()}
        </p>
        {panel.writes && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={write}
              onChange={(e) => setWrite(e.target.checked)}
            />
            {L(
              "Allow the next token to request changes for my approval",
              "السماح للرمز التالي بطلب تغييرات لموافقتي",
            )}
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy} onClick={() => run("rotate")}>
            {panel.token
              ? L("Rotate token", "تجديد الرمز")
              : L("Generate token", "إنشاء رمز")}
          </Button>
          {panel.token && (
            <Button
              variant="destructive"
              type="button"
              disabled={busy}
              onClick={() => run("revoke")}
            >
              {L("Revoke now", "إلغاء فوراً")}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => run("list")}
          >
            {L("Refresh", "تحديث")}
          </Button>
        </div>
        {raw && (
          <div className="space-y-2">
            <p>
              {L(
                "Save directly in Cosmo Secure Vault. Shown once for 60 seconds. Never paste into chat.",
                "احفظه في خزنة كوزمو الآمنة. يظهر مرة واحدة لمدة دقيقة. لا ترسله في المحادثة.",
              )}
            </p>
            <input
              dir="ltr"
              aria-label={L("One-time token", "رمز لمرة واحدة")}
              autoComplete="off"
              className="w-full bg-background p-2 font-mono"
              readOnly
              value={raw}
              onFocus={(e) => e.target.select()}
            />
            <Button variant="outline" type="button" onClick={() => setRaw("")}>
              {L("Hide token", "إخفاء الرمز")}
            </Button>
          </div>
        )}
        {failed && (
          <p role="alert">
            {L(
              "Could not confirm the change. Refresh and check the log before retrying.",
              "تعذر تأكيد التغيير. حدّث السجل وراجعه قبل المحاولة مجدداً.",
            )}
          </p>
        )}
        {panel.requests?.map((r) => (
          <section key={r.id} className="rounded-lg border p-3 space-y-2">
            <strong>
              {L("Review financial change", "مراجعة تغيير مالي")} ·{" "}
              {new Date(r.expires).toLocaleTimeString()}
            </strong>
            <pre dir="ltr" className="text-xs whitespace-pre-wrap break-all">
              {JSON.stringify(r.preview, null, 2)}
            </pre>
            <div className="flex gap-2">
              <Button
                type="button"
                disabled={busy || !panel.writes}
                onClick={() => run("apply", r.id)}
              >
                {L("Approve and apply", "موافقة وتنفيذ")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => run("reject", r.id)}
              >
                {L("Reject", "رفض")}
              </Button>
            </div>
          </section>
        ))}
        <details>
          <summary className="cursor-pointer">
            {L("Activity · last 100 calls", "النشاط · آخر ١٠٠ طلب")}
          </summary>
          <ol dir="ltr" className="max-h-80 overflow-auto text-xs break-all">
            {panel.audit?.map((a, i) => (
              <li key={a.at + i} className="border-b py-2">
                <strong>{a.status}</strong> {a.endpoint} · {a.scope} ·{" "}
                {new Date(a.at).toLocaleString()}
                <br />
                {[a.reference, a.request_key].filter(Boolean).join(" · ")}
              </li>
            ))}
          </ol>
        </details>
      </CardContent>
    </Card>
  );
}
