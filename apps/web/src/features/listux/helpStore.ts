import { create } from 'zustand';

/**
 * Open/close state for the rail Help popover, lifted into a store so the global
 * "?" hotkey (keyboard triage layer) can open the shortcuts cheat-sheet.
 */
interface HelpState {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
}

export const useHelpStore = create<HelpState>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
  toggle: () => set((s) => ({ open: !s.open })),
}));
