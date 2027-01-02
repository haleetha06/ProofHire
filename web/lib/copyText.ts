// Copies text to the clipboard and says whether it worked. The clipboard can be missing (plain http on a
// non-localhost address, older browsers) or refuse (permission), so a failure must be shown, never swallowed.
export type CopyOutcome = 'copied' | 'failed';

export const COPY_MESSAGE: Record<CopyOutcome, string> = {
  copied: 'Copied',
  failed: "Couldn't copy automatically. The link is selected: press Ctrl+C (or ⌘C on a Mac) to copy it.",
};

type ClipboardLike = { writeText?: (text: string) => Promise<void> } | undefined;

export async function copyText(text: string, clipboard: ClipboardLike = globalThis.navigator?.clipboard): Promise<CopyOutcome> {
  if (!clipboard?.writeText) return 'failed';
  try {
    await clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}
