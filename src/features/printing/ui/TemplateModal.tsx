import { createMemo, createSignal, For, Loading } from "solid-js";
import { call, errorMessage, http } from "../../../ui/api/client";
import { Field } from "../../../ui/components";
import { Modal } from "../../../ui/Modal";
import { toast } from "../../../ui/toast";
import { asKind, BLOCK_REFERENCE, isTemplateBody, KINDS, SAMPLE_TEMPLATE } from "./kinds";
import type { PrintKind, PrintTemplate, TemplateBody } from "./kinds";
import "./printing.css";

interface Sample { id: string; label: string }

/** Recent entities of the right type to preview a template against. Failure degrades to "no samples". */
async function loadSamples(kind: PrintKind): Promise<Sample[]> {
  try {
    if (kind === "batch") {
      const { batches } = await call(http.GET("/api/batches"));
      return batches.slice(0, 20).map((b) => ({ id: b.id, label: `${b.batchNumber}${b.productName ? " · " + b.productName : ""}` }));
    }
    const { orders } = await call(http.GET("/api/orders", { params: { query: { limit: "10" } } }));
    return orders.map((o) => ({ id: o.id, label: `${o.label}${o.customerName ? " · " + o.customerName : ""}` }));
  } catch {
    return [];
  }
}

export default function TemplateModal(props: { existing: PrintTemplate | undefined; readOnly: boolean; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = createSignal(() => props.existing?.name ?? "");
  const [kind, setKind] = createSignal<PrintKind>(() => props.existing?.kind ?? "order");
  const [isDefault, setIsDefault] = createSignal(() => props.existing?.isDefault ?? false);
  const [json, setJson] = createSignal(() => JSON.stringify(props.existing?.body ?? SAMPLE_TEMPLATE, null, 2));
  const [sampleId, setSampleId] = createSignal("");
  const [preview, setPreview] = createSignal("Press Preview to render the template.");
  const [err, setErr] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  const samples = createMemo(() => loadSamples(kind()));

  const parse = (): TemplateBody | null => {
    let v: unknown;
    try {
      v = JSON.parse(json());
    } catch (e) {
      setErr("Template JSON is invalid: " + errorMessage(e));
      return null;
    }
    if (!isTemplateBody(v)) {
      setErr("Template must be an object with a numeric widthChars and a blocks array");
      return null;
    }
    return v;
  };

  const runPreview = async () => {
    setErr("");
    const body = parse();
    if (!body) return;
    if (!sampleId()) return setErr("Choose a sample to preview with");
    try {
      const r = await call(http.POST("/api/print/preview", { body: { template: body, kind: kind(), entityId: sampleId() } }));
      setPreview(r.text);
    } catch (e) {
      setErr(errorMessage(e));
    }
  };

  const save = async () => {
    setErr("");
    if (!name().trim()) return setErr("Name is required");
    const body = parse();
    if (!body) return;
    const payload = { name: name().trim(), kind: kind(), body, isDefault: isDefault() };
    setBusy(true);
    try {
      if (props.existing) await call(http.PUT("/api/print/templates/{id}", { params: { path: { id: props.existing.id } }, body: payload }));
      else await call(http.POST("/api/print/templates", { body: payload }));
      toast("Template saved", "ok");
      props.onClose();
      props.onSaved();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      wide
      title={props.existing ? (props.readOnly ? "Template" : "Edit template") : "New template"}
      cancelLabel={props.readOnly ? "Close" : "Cancel"}
      onClose={() => props.onClose()}
      footer={props.readOnly ? undefined : <button type="button" class="primary" disabled={busy()} onClick={() => void save()}>Save</button>}
    >
      <div class="row">
        <Field label="Name"><input value={name()} disabled={props.readOnly} onInput={(e) => setName(e.currentTarget.value)} /></Field>
        <Field label="Kind">
          <select value={kind()} disabled={props.readOnly} onChange={(e) => { setKind(asKind(e.currentTarget.value)); setSampleId(""); }}>
            <For each={KINDS}>{(k) => <option value={k.id}>{k.label}</option>}</For>
          </select>
        </Field>
      </div>
      <Field label="Use as default for this kind">
        <input type="checkbox" checked={isDefault()} disabled={props.readOnly} onChange={(e) => setIsDefault(e.currentTarget.checked)} />
      </Field>
      <Field label="Template (JSON)">
        <textarea class="tpl-json" rows="16" spellcheck={false} readonly={props.readOnly} value={json()} onInput={(e) => setJson(e.currentTarget.value)} />
      </Field>
      <details class="block-ref">
        <summary>Block reference</summary>
        <p class="small muted">A template is {"{ widthChars (20–64), blocks: [...] }"}. Use {"{{variable}}"} placeholders; unknown ones print as empty.</p>
        <For each={BLOCK_REFERENCE}>
          {(b) => (
            <div>
              <strong>{b.type}</strong> – {b.description}
              <div class="mono small">{b.example}</div>
            </div>
          )}
        </For>
      </details>
      <div class="filters preview-row">
        <Field label="Preview with">
          <Loading fallback={<select disabled><option>Loading samples…</option></select>}>
            <select value={sampleId()} onChange={(e) => setSampleId(e.currentTarget.value)}>
              <option value="">{samples().length ? "Choose a sample…" : "No sample data available"}</option>
              <For each={samples()}>{(s) => <option value={s.id}>{s.label}</option>}</For>
            </select>
          </Loading>
        </Field>
        <button type="button" onClick={() => void runPreview()}>Preview</button>
      </div>
      <div class="ticket">{preview()}</div>
      <div class="err" role="alert" hidden={!err()}>{err()}</div>
    </Modal>
  );
}
