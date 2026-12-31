import { createMemo, isPending, Loading, refresh, Show } from "solid-js";
import { useNavigate, useParams } from "@solidjs/router";
import { call, errorMessage, fetchBytes, http } from "../../../ui/api/client";
import { Badge, PageHead } from "../../../ui/components";
import { attempt, toast } from "../../../ui/toast";
import { download, fmtDate } from "../../../ui/lib/format";
import { bleSupported, printBytes } from "./ble-printer";
import { kindLabel, PRINTER_BADGE } from "./kinds";
import "./printing.css";

export default function JobDetail() {
  const navigate = useNavigate();
  const params = useParams<{ id: string }>();
  const job = createMemo(() => call(http.GET("/api/print/jobs/{id}", { params: { path: { id: params.id } } })));
  const printers = createMemo(() => call(http.GET("/api/print/printers")).catch(() => ({ printers: [] })));
  const printer = createMemo(() => printers().printers.find((p) => p.id === job().printerId));

  const bytesPath = (id: string) => `/api/print/jobs/${encodeURIComponent(id)}/bytes`;

  const reprint = async () => {
    const r = await attempt(() => call(http.POST("/api/print/jobs/{id}/reprint", { params: { path: { id: job().id } }, body: {} })));
    if (r && r !== true) {
      toast(`Reprint ${r.status}`, r.status === "failed" ? "bad" : "ok");
      navigate(`/printing/jobs/${r.id}`);
    }
  };

  const downloadBytes = async () => {
    try {
      download(`print-${job().id.slice(0, 8)}.bin`, (await fetchBytes(bytesPath(job().id))).slice());
    } catch (e) {
      toast(errorMessage(e), "bad");
    }
  };

  const printViaBluetooth = async () => {
    const id = job().id;
    let ok = false;
    try {
      await printBytes(await fetchBytes(bytesPath(id)));
      ok = true;
      toast("Sent to the printer", "ok");
    } catch (e) {
      toast(errorMessage(e), "bad");
    }
    await attempt(() => call(http.POST("/api/print/jobs/{id}/ack", { params: { path: { id } }, body: { ok } })));
    refresh(job);
  };

  return (
    <>
      <div class="small"><a href="/printing">← All print jobs</a></div>
      <Loading fallback={<div class="muted">Loading print job…</div>}>
        <div class={{ stale: isPending(() => job()) }}>
          <PageHead title={`${kindLabel(job().kind)} job`} subtitle={fmtDate(job().createdAt)}>
            <button type="button" onClick={() => void reprint()}>Reprint</button>
            <button type="button" onClick={() => void downloadBytes()}>Download ESC/POS</button>
            <Show when={printer()?.kind === "ble" && job().status === "queued"}>
              <button type="button" class="primary" disabled={!bleSupported()}
                title={bleSupported() ? "" : "Bluetooth is not available in this browser"}
                onClick={() => void printViaBluetooth()}>
                Print via Bluetooth
              </button>
            </Show>
          </PageHead>
          <div class="filters">
            <Badge text={job().status} />
            <Show when={printer()} fallback={<span class="muted">Printer removed</span>}>
              {(p) => (
                <>
                  <Badge text={p().kind} kind={PRINTER_BADGE[p().kind]} />
                  <span class="muted">{p().name}</span>
                </>
              )}
            </Show>
            <Show when={job().copies > 1}><span class="muted">{job().copies} copies</span></Show>
          </div>
          <Show when={job().error}>{(e) => <div class="err" role="alert">{e()}</div>}</Show>
          <Show when={printer()?.kind === "virtual"}>
            <p class="muted small">Virtual printer: the ticket is shown below as printed.</p>
          </Show>
          {/* Plain-text rendering only: the preview's `html` field is never injected. */}
          <div class="ticket">{job().text}</div>
        </div>
      </Loading>
    </>
  );
}
