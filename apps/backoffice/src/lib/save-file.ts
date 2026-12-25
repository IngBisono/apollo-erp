/** Hands a downloaded file to the browser. */
export function saveFile(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Some browsers read the address after the click returns.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
