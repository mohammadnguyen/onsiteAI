/** One entry in a line: its words, its day, its writer (DEC-SITELOG-JOB-001). */
import { entryDay, entryDayTime, entryHeadline, entryIncomplete, entryWriter } from '../entryLine';
import { OTHER, WORKER, at, entry } from './support/screens';

const t = (key: string, opts?: { count: number }) => (opts ? `${key}=${opts.count}` : key);

describe('the headline', () => {
  it('is the first line that says something', () => {
    const e = entry('e1', { text: '\n   \r\n  Fence posts are in  \nGate next week' });
    expect(entryHeadline(e, t)).toBe('Fence posts are in');
  });

  it('is what the entry holds when it has no text', () => {
    const e = entry('e1', { text: null, files: ['image', 'audio', 'image'] });
    expect(entryHeadline(e, t)).toBe('siteLog.list.count_image=2 · siteLog.list.count_audio=1');
  });

  it('says so when there is neither', () => {
    expect(entryHeadline(entry('e1', { text: null }), t)).toBe('siteLog.list.no_text');
  });

  it('counts no file that did not arrive', () => {
    const some = entry('e1', { text: null, files: ['image'], lost: ['image', 'audio'] });
    expect(entryHeadline(some, t)).toBe('siteLog.list.count_image=1');
    const none = entry('e2', { text: null, lost: ['image'] });
    expect(entryHeadline(none, t)).toBe('siteLog.list.no_text');
  });
});

describe('an entry that is not all there', () => {
  it('says so while a file is missing', () => {
    expect(entryIncomplete(entry('e1', { lost: ['image'] }), t)).toBe('siteLog.status.partial_failed');
    expect(entryIncomplete(entry('e2', { files: ['image'] }), t)).toBeNull();
  });

  it('is not one whose phone only missed the last step: nothing is missing from it', () => {
    const e = entry('e1', { files: ['image'] });
    expect(entryIncomplete({ ...e, capture_status: 'pending_upload' }, t)).toBeNull();
  });
});

describe('the day it was recorded', () => {
  const now = new Date(2026, 11, 22);

  it('is this phone’s day, not the server’s', () => {
    // Built from local parts on both ends of the day: whatever zone this
    // runs in, one of the two is another day in UTC unless that zone is UTC.
    expect(entryDay(at(5, 3, '00:10', 2026), now)).toBe('05/03');
    expect(entryDay(at(5, 3, '23:50', 2026), now)).toBe('05/03');
  });

  it('has the year when it is not this year', () => {
    expect(entryDay(at(22, 12, '15:40', 2025), now)).toBe('22/12/2025');
  });

  it('comes with the time in the full list', () => {
    expect(entryDayTime(at(5, 3, '07:05', 2026), now)).toBe('05/03 07:05');
    expect(entryDayTime(at(5, 3, '07:05', 2025), now)).toBe('05/03/2025 07:05');
  });
});

describe('the writer', () => {
  it('is "you" for the reader’s own, and a name for anybody else’s', () => {
    expect(entryWriter(entry('e1', { by: WORKER }), WORKER.user_id, t)).toBe('siteLog.job.you');
    expect(entryWriter(entry('e2', { by: OTHER }), WORKER.user_id, t)).toBe(OTHER.full_name);
    expect(entryWriter(entry('e3', { by: WORKER }), null, t)).toBe(WORKER.full_name);
  });
});
