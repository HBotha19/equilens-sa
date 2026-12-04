/** Copies text, even where the Clipboard API is blocked (older iOS Safari, insecure origins) */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** An amount as SARS eFiling takes it: digits and a decimal point, no R, no spaces ("18.48", "-4.91") */
export const efilingAmount = (amount: number) => (Math.round(amount * 100) / 100).toFixed(2);
