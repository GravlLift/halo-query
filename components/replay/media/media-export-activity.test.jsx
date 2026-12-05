import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ChakraProvider, defaultSystem, Dialog, Portal } from '@chakra-ui/react';
import { MediaExportActivity } from './media-export-activity';
import { MediaPanel } from './media-panel';
import { MediaItem } from './media-item';
import { createMediaBundle } from './media-bundle';
import { mediaExportStore } from './media-export-store';
import { prepareMediaForExport } from './media-trim';
import cssesc from 'cssesc';

jest.mock('../../ui/toaster', () => ({ toaster: { create: jest.fn() } }));
jest.mock('./media-item', () => ({ MediaItem: jest.fn(() => null) }));
jest.mock('./media-source-dialog', () => ({
  MediaSourceDialog: ({ onSelect }) => (
    <button
      onClick={() =>
        onSelect({ kind: 'file', file: new File(['media'], 'test.mp4') })
      }
    >
      Select media
    </button>
  ),
}));
jest.mock('./media-bundle', () => ({
  createMediaBundle: jest.fn(),
  streamMediaBundle: jest.fn(),
}));
jest.mock('./media-trim', () => ({
  prepareMediaForExport: jest.fn(async (configuration, sources) => ({
    configuration,
    sources,
    dispose: async () => {},
  })),
}));

it('keeps progress and completed export history available after replay navigation', async () => {
  let finish;
  let report;
  let reportTrim;
  let finishTrim;
  prepareMediaForExport.mockImplementationOnce(
    (configuration, sources, duration, onProgress, onWarning) => {
      reportTrim = onProgress;
      return new Promise((resolve) => {
        finishTrim = () => {
          onWarning('One recording was kept untrimmed.');
          resolve({ configuration, sources, dispose: async () => {} });
        };
      });
    },
  );
  createMediaBundle.mockImplementation((configuration, sources, onProgress) => {
    report = onProgress;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const originalPicker = window.showSaveFilePicker;
  const click = jest
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {});
  URL.createObjectURL = jest.fn(() => 'blob:export');
  URL.revokeObjectURL = jest.fn();
  delete window.showSaveFilePicker;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const props = {
    clock: { current: 0 },
    timeMs: 0,
    playing: false,
    speed: 1,
    waiting: false,
    aligning: false,
    onAligningChange: () => {},
    matchDurationMs: 3000,
    match: {
      MatchId: 'match',
      MatchInfo: {
        StartTime: '2024-01-01',
        UgcGameVariant: {},
        MapVariant: {},
      },
    },
  };
  const render = (showPanel) =>
    root.render(
      <ChakraProvider value={defaultSystem}>
        <MediaExportActivity />
        {showPanel ? <MediaPanel {...props} /> : <div>Another page</div>}
      </ChakraProvider>,
    );
  try {
    await act(async () => render(true));
    expect(
      container.querySelector('[aria-label^="Show export history"]'),
    ).toBeNull();
    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent === 'Select media')
        .click(),
    );
    await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(0));
    await act(async () =>
      container
        .querySelector('[aria-label="Export media configuration"]')
        .click(),
    );
    expect(container.textContent).toContain('Exports');
    expect(
      container.querySelector('[aria-label="Export media configuration"]')
        .disabled,
    ).toBe(true);
    expect(container.textContent).toContain('Trimming');
    await act(async () => reportTrim(1, 1));
    expect(
      container
        .querySelector('[role="progressbar"]')
        .getAttribute('aria-valuenow'),
    ).toBe('100');
    await act(async () => finishTrim());
    await act(async () =>
      report({
        completedBytes: 5 * 1024 ** 2,
        totalBytes: 10 * 1024 ** 2,
        finalizing: false,
      }),
    );
    expect(
      container
        .querySelector('[role="progressbar"]')
        .getAttribute('aria-valuenow'),
    ).toBe('50');
    expect(
      container
        .querySelector('[role="progressbar"]')
        .getAttribute('aria-label'),
    ).toContain('match.zip');
    expect(container.textContent).toContain('5.0 / 10.0 MB');
    await act(async () =>
      container.querySelector('[aria-label="Collapse exports"]').click(),
    );
    expect(container.textContent).not.toContain('Exports');
    await act(async () => render(false));
    await act(async () => finish(new Blob(['archive'])));
    expect(click).toHaveBeenCalledTimes(1);
    expect(mediaExportStore.getSnapshot().at(0).stage).toBe('complete');
    expect(container.textContent).toContain('Another page');
    await act(async () =>
      container.querySelector('[aria-label^="Show export history"]').click(),
    );
    expect(container.textContent).toContain('2024-01-01 00:00 - match.zip');
    expect(container.textContent).toContain('Download started');
    expect(container.textContent).toContain(
      'One recording was kept untrimmed.',
    );
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    let fail;
    createMediaBundle.mockImplementationOnce(
      (configuration, sources, onProgress) => {
        report = onProgress;
        return new Promise((resolve, reject) => {
          fail = reject;
        });
      },
    );
    await act(async () => render(true));
    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent === 'Select media')
        .click(),
    );
    await act(async () => MediaItem.mock.calls.at(-1)[0].onOffsetChange(2));
    await act(async () =>
      container.querySelector('[aria-label="Collapse exports"]').click(),
    );
    expect(container.textContent).not.toContain('Exports');
    await act(async () =>
      container
        .querySelector('[aria-label="Export media configuration"]')
        .click(),
    );
    expect(container.textContent).toContain('Exports');
    expect(container.querySelector('[aria-label="Collapse exports"]')).not.toBeNull();
    await act(async () =>
      report({ completedBytes: 1, totalBytes: 10, finalizing: false }),
    );
    expect(
      container
        .querySelector('[role="progressbar"]')
        .getAttribute('aria-valuenow'),
    ).toBe('10');
    await act(async () => fail(new Error('Disk full')));
    expect(container.textContent).toContain('Disk full');
    expect(container.textContent).toContain('Download started');
    expect(
      mediaExportStore
        .getSnapshot()
        .slice(0, 2)
        .map((job) => job.stage),
    ).toEqual(['failed', 'complete']);
    window.showSaveFilePicker = jest.fn(async () => {
      throw new DOMException('Cancelled', 'AbortError');
    });
    await act(async () =>
      container
        .querySelector('[aria-label="Export media configuration"]')
        .click(),
    );
    expect(container.textContent).toContain('Cancelled');
    expect(
      mediaExportStore
        .getSnapshot()
        .slice(0, 3)
        .map((job) => job.stage),
    ).toEqual(['cancelled', 'failed', 'complete']);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    click.mockRestore();
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    if (originalPicker === undefined) delete window.showSaveFilePicker;
    else window.showSaveFilePicker = originalPicker;
  }
});

it('keeps export controls inside the replay modal and shares collapse state with the page', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const originalCSS = globalThis.CSS;
  globalThis.CSS = { ...originalCSS, escape: (value) => cssesc(value, { isIdentifier: true }) };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      mediaExportStore.setExpanded(true);
      mediaExportStore.start('modal-test.zip');
      root.render(<ChakraProvider value={defaultSystem}>
        <MediaExportActivity />
        <Dialog.Root>
          <Dialog.Trigger asChild><button>Open replay</button></Dialog.Trigger>
          <Portal><Dialog.Backdrop /><Dialog.Positioner><Dialog.Content>
            <Dialog.Title>Replay</Dialog.Title>
            <Dialog.CloseTrigger asChild><button>Close replay</button></Dialog.CloseTrigger>
            <Dialog.Body>Replay content</Dialog.Body>
            <MediaExportActivity />
          </Dialog.Content></Dialog.Positioner></Portal>
        </Dialog.Root>
      </ChakraProvider>);
    });
    await act(async () => Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Open replay').click());
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const collapse = dialog.querySelector('[aria-label="Collapse exports"]');
    expect(collapse).not.toBeNull();
    expect(dialog.textContent).toContain('modal-test.zip');
    await act(async () => collapse.click());
    expect(mediaExportStore.getExpandedSnapshot()).toBe(false);
    expect(dialog.querySelector('[aria-label^="Show export history"]')).not.toBeNull();
    await act(async () => dialog.querySelector('button[data-part="close-trigger"]').click());
    const pageButton = container.querySelector('[aria-label^="Show export history"]');
    expect(pageButton).not.toBeNull();
    await act(async () => pageButton.click());
    expect(container.textContent).toContain('modal-test.zip');
  } finally {
    await act(async () => root.unmount());
    container.remove();
    globalThis.CSS = originalCSS;
  }
});
