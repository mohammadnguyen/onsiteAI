/** What is asked of the phone, and that nothing asked for is lost or undone. */
jest.mock('expo-notifications', () => require('./iphone').notifications);

import { Linking } from 'react-native';

import * as phone from '../phone';
import type { Reminder } from '../plan';
import { iphone } from './iphone';

const say = (day: string, time = '15:00', title = 'Pay day today'): Reminder => ({
  day,
  time,
  title,
  body: 'Open Forey to see the list',
});

beforeEach(() => {
  iphone.reset();
  iphone.status = 'granted';
});

it('hands the phone a day and a time on its own clock, once', async () => {
  await phone.plan('payDay', [say('2027-03-12')]);
  expect(iphone.held.get('payDay:2027-03-12T15:00')).toEqual({
    identifier: 'payDay:2027-03-12T15:00',
    content: { title: 'Pay day today', body: 'Open Forey to see the list', sound: true },
    trigger: {
      type: 'calendar',
      year: 2027,
      month: 3,
      day: 12,
      hour: 15,
      minute: 0,
      repeats: false,
    },
  });
  expect(await phone.planned()).toEqual([{ kind: 'payDay', day: '2027-03-12', time: '15:00' }]);
});

it('holds exactly what was planned last, and leaves the other kind alone', async () => {
  await phone.plan('payDay', [say('2027-03-12'), say('2027-03-19')]);
  await phone.plan('clientPayments', [say('2027-03-19', '09:00')]);
  await phone.plan('payDay', [say('2027-03-19', '07:30'), say('2027-03-26', '15:00')]);
  expect(iphone.moments('payDay')).toEqual(['2027-03-19 07:30', '2027-03-26 15:00']);
  expect(iphone.moments('clientPayments')).toEqual(['2027-03-19 09:00']);
  await phone.plan('payDay', []);
  expect(iphone.moments()).toEqual(['2027-03-19 09:00']);
});

it('puts the new words in the place of the old ones', async () => {
  await phone.plan('payDay', [say('2027-03-12')]);
  await phone.plan('payDay', [say('2027-03-12', '15:00', '今天发工资')]);
  expect(iphone.says()).toEqual(['2027-03-12 15:00 今天发工资: Open Forey to see the list']);
});

it('has nothing left once it was cleared, also when a plan was still being written', async () => {
  iphone.onLockScreen = ['payDay:2027-03-05T15:00'];
  const writing = phone.plan('payDay', [say('2027-03-12'), say('2027-03-19')]);
  await phone.clear();
  await writing;
  expect(iphone.moments()).toEqual([]);
  expect(iphone.onLockScreen).toEqual([]);
});

it('goes on after something went wrong', async () => {
  iphone.refuses = true;
  await expect(phone.plan('payDay', [say('2027-03-12')])).rejects.toThrow();
  iphone.refuses = false;
  await phone.plan('payDay', [say('2027-03-12')]);
  expect(iphone.moments()).toEqual(['2027-03-12 15:00']);
});

it('says whether the phone allows it, and lets iOS ask', async () => {
  iphone.status = 'undetermined';
  expect(await phone.permission()).toBe('not_asked');
  iphone.owner = 'denied';
  expect(await phone.askPermission()).toBe('denied');
  expect(await phone.permission()).toBe('denied');
  // The owner changed their mind, in the phone's own settings.
  iphone.status = 'granted';
  expect(await phone.permission()).toBe('allowed');
  expect(iphone.asked).toBe(1);
});

it.each([
  ['nowhere', [false, false, false], 'denied'],
  ['nowhere, on a phone without one of the places', [false, null, false], 'denied'],
  ['only on the lock screen', [false, true, false], 'allowed'],
  ['only in the list one pulls down', [false, false, true], 'allowed'],
  ['wherever that is: it does not say', [null, null, null], 'allowed'],
])('allowed and shown %s', async (_, [banners, lockScreen, centre], said) => {
  iphone.places = { banners, lockScreen, centre };
  expect(await phone.permission()).toBe(said);
});

it('is shown while the app is open as well, without a number on its icon', async () => {
  await phone.planned();
  await expect(iphone.handler?.handleNotification()).resolves.toEqual({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  });
});

describe('a tap', () => {
  it('is told, while the app runs and when it started the app, and only once', () => {
    const told = jest.fn();
    // Before anybody listens: this one started the app.
    iphone.tap('payDay:2027-03-12T15:00');
    const stop = phone.onTap(told);
    expect(told.mock.calls).toEqual([['payDay']]);
    iphone.tap('clientPayments:2027-03-12T09:00');
    expect(told.mock.calls).toEqual([['payDay'], ['clientPayments']]);
    stop();
    iphone.tap('payDay:2027-03-19T15:00');
    phone.onTap(jest.fn())();
    const next = jest.fn();
    phone.onTap(next)();
    expect(next).not.toHaveBeenCalled();
    expect(told).toHaveBeenCalledTimes(2);
  });

  it('on something else is none of this', () => {
    const told = jest.fn();
    const stop = phone.onTap(told);
    iphone.tap('something-else');
    stop();
    expect(told).not.toHaveBeenCalled();
  });
});

it('opens the page of the app in the settings of the phone', () => {
  const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  phone.openPhoneSettings();
  expect(open).toHaveBeenCalledTimes(1);
  open.mockRestore();
});

describe('without the part that reminds', () => {
  /** The same file, as another phone loads it. */
  function onAnotherPhone(os: string, notifications: () => object): typeof phone {
    jest.resetModules();
    jest.doMock('expo-notifications', notifications);
    require('react-native').Platform.OS = os;
    return require('../phone');
  }

  async function expectNone(alone: typeof phone) {
    expect(await alone.permission()).toBe('none');
    expect(await alone.askPermission()).toBe('none');
    await alone.plan('payDay', [say('2027-03-12')]);
    await alone.clear();
    expect(await alone.planned()).toEqual([]);
    alone.onTap(jest.fn())();
  }

  it('is not even looked for on a phone that is not an iPhone', async () => {
    const looked = jest.fn(() => require('./iphone').notifications);
    await expectNone(onAnotherPhone('android', looked));
    expect(looked).not.toHaveBeenCalled();
    expect(await onAnotherPhone('ios', looked).permission()).toBe('not_asked');
    expect(looked).toHaveBeenCalledTimes(1);
  });

  it('is not loaded into an app that was built without it: that would end the app', async () => {
    const loaded = jest.fn(() => require('./iphone').notifications);
    const nativePart = jest.fn(() => null);
    jest.doMock('expo', () => ({ requireOptionalNativeModule: nativePart }));
    await expectNone(onAnotherPhone('ios', loaded));
    jest.dontMock('expo');
    expect(nativePart).toHaveBeenCalled();
    expect(loaded).not.toHaveBeenCalled();
  });
});
