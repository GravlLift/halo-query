import { MediaExportStore } from './media-export-store';

it('retains independently progressing and completed exports after subscribers leave', () => {
  const store = new MediaExportStore();
  const listener = jest.fn();
  const unsubscribe = store.subscribe(listener);
  const first = store.start('first.zip');
  const snapshot = store.getSnapshot();
  const second = store.start('second.zip');
  store.update(first, { stage: 'trimming', completed: 1, total: 2 });
  unsubscribe();
  store.update(second, { stage: 'failed', error: 'Disk full' });
  store.update(first, { stage: 'complete', completed: 2, total: 2 });
  expect(snapshot[0].stage).toBe('selecting');
  expect(listener).toHaveBeenCalledTimes(3);
  expect(store.getSnapshot()).toEqual([
    expect.objectContaining({
      id: second,
      filename: 'second.zip',
      stage: 'failed',
      error: 'Disk full',
    }),
    expect.objectContaining({
      id: first,
      filename: 'first.zip',
      stage: 'complete',
      completed: 2,
    }),
  ]);
});

it('shares collapse state and only notifies when it changes', () => {
  const store = new MediaExportStore();
  const listener = jest.fn();
  const unsubscribe = store.subscribe(listener);
  expect(store.getExpandedSnapshot()).toBe(true);
  store.setExpanded(false);
  store.setExpanded(false);
  expect(store.getExpandedSnapshot()).toBe(false);
  expect(listener).toHaveBeenCalledTimes(1);
  store.setExpanded(true);
  expect(store.getExpandedSnapshot()).toBe(true);
  expect(listener).toHaveBeenCalledTimes(2);
  unsubscribe();
});

it('reopens the activity when another export starts', () => {
  const store = new MediaExportStore();
  store.start('first.zip');
  store.setExpanded(false);
  const listener = jest.fn(() => {
    expect(store.getExpandedSnapshot()).toBe(true);
    expect(store.getSnapshot()[0].filename).toBe('second.zip');
  });
  store.subscribe(listener);

  store.start('second.zip');

  expect(listener).toHaveBeenCalledTimes(1);
  expect(store.getExpandedSnapshot()).toBe(true);
  expect(store.getSnapshot()).toHaveLength(2);
});
