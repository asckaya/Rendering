import { useState } from 'react';
import type { OverlayName } from './components/Overlay';

/** Pages replace the workspace; `run` is the conversation and preview themselves. */
export type PageName = 'run' | 'experts' | 'workflow' | 'library' | 'knowledge';
/** Overlays stack on top of the current page, and the last one is the topmost. */
export type ModalName = OverlayName | 'library';

export interface Surface {
  readonly page: PageName;
  readonly modals: readonly ModalName[];
}

const RUN: Surface = { page: 'run', modals: [] };

function without(surface: Surface, modal: ModalName): Surface {
  return {
    ...surface,
    modals: surface.modals.filter((item) => item !== modal),
  };
}

/**
 * What the window shows: one page, plus overlays stacked above it.
 *
 * Overlays stack because the skill library opens above a task panel or an expert team; modelling
 * that as a list keeps "close" meaning "return to what was underneath" instead of a guessed page.
 */
export function useSurface() {
  const [surface, setSurface] = useState<Surface>(RUN);
  return {
    page: surface.page,
    modals: surface.modals,
    showPage: (page: PageName) => setSurface({ page, modals: [] }),
    showRun: () => setSurface(RUN),
    openModal: (modal: ModalName) =>
      setSurface((current) =>
        current.modals.includes(modal)
          ? current
          : { ...current, modals: [...current.modals, modal] },
      ),
    closeModal: (modal: ModalName) => setSurface((current) => without(current, modal)),
    toggleModal: (modal: ModalName) =>
      setSurface((current) =>
        current.modals.includes(modal)
          ? without(current, modal)
          : {
              ...current,
              modals: [...current.modals, modal],
            },
      ),
    closeModals: () =>
      setSurface((current) => (current.modals.length === 0 ? current : { ...current, modals: [] })),
  };
}
