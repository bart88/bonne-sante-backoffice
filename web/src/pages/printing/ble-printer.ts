// Web Bluetooth printing for BLE thermal printers.
// NOTE: UNTESTED AGAINST HARDWARE. Written from the common service/characteristic layouts of cheap
// ESC/POS thermal printers; expect to adjust the UUID list or chunk size for a specific model.
const SERVICES = [
  "000018f0-0000-1000-8000-00805f9b34fb",
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
];
const CHUNK = 100;
const GAP_MS = 30;

let rememberedDeviceId: string | null = null; // in memory only, for this page session

export const bleSupported = (): boolean => typeof navigator !== "undefined" && !!navigator.bluetooth;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const reason = (e: unknown, fallback = "unknown error") => (e instanceof Error && e.message ? e.message : fallback);

async function pickDevice(bluetooth: Bluetooth): Promise<BluetoothDevice> {
  if (rememberedDeviceId && bluetooth.getDevices) {
    try {
      const known = await bluetooth.getDevices();
      const d = known.find((x) => x.id === rememberedDeviceId);
      if (d) return d;
    } catch { /* fall through to the chooser */ }
  }
  try {
    return await bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
  } catch (e) {
    if (e instanceof Error && e.name === "NotFoundError") throw new Error("No Bluetooth device was selected");
    if (e instanceof Error && e.name === "SecurityError") throw new Error("Bluetooth permission was blocked");
    throw new Error("Could not open the Bluetooth chooser: " + reason(e));
  }
}

async function findWritable(server: BluetoothRemoteGATTServer): Promise<BluetoothRemoteGATTCharacteristic | null> {
  for (const uuid of SERVICES) {
    let chars: BluetoothRemoteGATTCharacteristic[];
    try {
      const service = await server.getPrimaryService(uuid);
      chars = await service.getCharacteristics();
    } catch { continue; }
    const c = chars.find((x) => x.properties.writeWithoutResponse || x.properties.write);
    if (c) return c;
  }
  return null;
}

/** Sends raw ESC/POS bytes to a BLE printer chosen by the user. Throws readable Errors. */
export async function printBytes(bytes: Uint8Array): Promise<void> {
  const bluetooth = typeof navigator !== "undefined" ? navigator.bluetooth : undefined;
  if (!bluetooth) throw new Error("Bluetooth is not available in this browser");
  if (!bytes.length) throw new Error("Nothing to print");
  const device = await pickDevice(bluetooth);
  rememberedDeviceId = device.id;
  const gatt = device.gatt;
  if (!gatt) throw new Error("This device does not support GATT");
  let server: BluetoothRemoteGATTServer;
  try {
    server = await gatt.connect();
  } catch (e) {
    throw new Error("Could not connect to the printer: " + reason(e));
  }
  try {
    const ch = await findWritable(server);
    if (!ch) throw new Error("No writable printer characteristic found");
    const noResp = ch.properties.writeWithoutResponse;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const part = bytes.slice(i, i + CHUNK);
      if (noResp && ch.writeValueWithoutResponse) await ch.writeValueWithoutResponse(part);
      else await ch.writeValue(part);
      await sleep(GAP_MS);
    }
  } finally {
    try { gatt.disconnect(); } catch { /* already disconnected */ }
  }
}
