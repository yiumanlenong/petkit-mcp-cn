import { jest } from '@jest/globals';
import axios from 'axios';
import MockAdapter from 'axios-mock-adapter';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PetkitCloudAPI, localDayCompact, localWeekdayRepeats, timezoneOffsetHours } from '../lib/petkit-api';

const REGION_SERVER_URL = 'https://passport.petkt.com/6/account/regionservers';
const US_BASE_URL = 'https://api.petkt.com/latest/';
const CN_BASE_URL = 'https://api.petkit.cn/6/';

// Confirmed live against a real account: /account/regionservers returns one entry
// per country, with a 2-letter ISO code as `id` (sent back lowercased on login) and
// several countries sharing the same regional `gateway`.
const MOCK_REGION_LIST = {
  result: {
    list: [
      { name: 'United States', id: 'US', gateway: US_BASE_URL },
      { name: 'China', id: 'CN', gateway: 'https://ignored.example/' },
    ],
  },
};

const MOCK_LOGIN_RESPONSE = {
  result: {
    session: { id: 'mock-session-token', userId: '42', expiresIn: 3600 },
  },
};

const MOCK_GROUP_LIST = {
  result: [{ groupId: 555 }],
};

const MOCK_DEVICE_ROSTER = {
  result: {
    devices: [
      { id: 100, type: 'D4' },
      { id: 200, type: 'W5' },
    ],
    hasRelay: false,
  },
};

// Shape confirmed against a real D4 device_detail response.
const MOCK_FEEDER_DETAIL = {
  result: {
    id: 100,
    name: 'Solo',
    sn: '20260627G10283',
    firmware: '1.267',
    desc: 'Next Dispense: 17:30',
    settings: { manualLock: 0, lightMode: 1, feedSound: 1, foodWarn: 0 },
    state: {
      food: 1, batteryPower: 0, batteryStatus: 0, desiccantLeftDays: 27, feeding: 0,
      feedState: {
        realAmountTotal: 50, planAmountTotal: 60, addAmountTotal: 10, planRealAmountTotal: 40,
        times: 3, feedTimes: { '24300': 1, '43200': 1, '63000': 3, '82800': 3 },
      },
    },
    // Feeding plan: one entry per weekday, `repeats` 1 = Sunday ... 7 = Saturday
    // (confirmed live: a Thursday-only meal showed up under repeats 5).
    // `amount` is in the same units as saveDailyFeed (1/10 cup in the app = 10).
    multiFeedItem: {
      isExecuted: 1,
      feedDailyList: [
        {
          suspended: 0,
          repeats: 1,
          items: [
            { id: '24300', time: 24300, amount: 20, name: 'Breakfast' },
            { id: '63000', time: 63000, amount: 10, name: 'Dinner' },
          ],
        },
        {
          suspended: 1,
          repeats: 2,
          items: [{ id: '43200', time: 43200, amount: 30, name: 'Lunch' }],
        },
        { suspended: 0, repeats: 3 },
      ],
    },
  },
};

// A Monday - repeats 2 in the fixture plan, which is suspended.
const MONDAY_NOON_UTC = new Date('2026-09-28T12:00:00Z');

function credentials() {
  return { email: 'test@example.com', password: 'secret', region: 'United States' };
}

describe('PetkitCloudAPI', () => {
  let mock: MockAdapter;
  let api: PetkitCloudAPI;
  // Per-test session cache so tests never touch the real ~/.petkit-mcp-cn/.
  let sessionDir: string;
  let sessionFile: string;

  beforeEach(() => {
    mock = new MockAdapter(axios);
    sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'petkit-test-'));
    sessionFile = path.join(sessionDir, 'session.json');
    process.env.PETKIT_SESSION_FILE = sessionFile;
    api = new PetkitCloudAPI(credentials(), { retryDelays: [0, 0, 0], now: () => MONDAY_NOON_UTC });
  });

  afterEach(() => {
    mock.restore();
    delete process.env.PETKIT_SESSION_FILE;
    fs.rmSync(sessionDir, { recursive: true, force: true });
  });

  function mockAuthFlow() {
    mock.onPost(REGION_SERVER_URL).reply(200, MOCK_REGION_LIST);
    mock.onPost(`${US_BASE_URL}user/login`).reply(200, MOCK_LOGIN_RESPONSE);
    mock.onPost(`${US_BASE_URL}group/family/list`).reply(200, MOCK_GROUP_LIST);
  }

  // Write operations resolve the feeder type from the roster when the feeder was
  // never listed, so tests that exercise them need the roster mocked too.
  function mockRoster() {
    mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, MOCK_DEVICE_ROSTER);
  }

  // --- localWeekdayRepeats ---

  describe('localWeekdayRepeats()', () => {
    it('numbers the week from Sunday = 1, the way feedDailyList.repeats does', () => {
      expect(localWeekdayRepeats('UTC', new Date('2026-09-27T12:00:00Z'))).toBe(1); // Sunday
      expect(localWeekdayRepeats('UTC', new Date('2026-10-01T12:00:00Z'))).toBe(5); // Thursday
      expect(localWeekdayRepeats('UTC', new Date('2026-10-03T12:00:00Z'))).toBe(7); // Saturday
    });

    it('uses the weekday in the given timezone, not in UTC', () => {
      // Saturday 23:30 UTC is already Sunday 01:30 in Amsterdam.
      expect(localWeekdayRepeats('Europe/Amsterdam', new Date('2026-10-03T23:30:00Z'))).toBe(1);
    });
  });

  // --- timezoneOffsetHours ---

  describe('timezoneOffsetHours()', () => {
    it('returns 0.0 for UTC', () => {
      expect(timezoneOffsetHours('UTC')).toBe('0.0');
    });
  });

  // --- localDayCompact ---

  describe('localDayCompact()', () => {
    // 23:30 UTC on Oct 1 is already 01:30 on Oct 2 in Amsterdam (CEST, UTC+2).
    const lateUtc = new Date('2026-10-01T23:30:00Z');

    it('returns the calendar day in the given timezone, not in UTC', () => {
      expect(localDayCompact('Europe/Amsterdam', lateUtc)).toBe('20261002');
    });

    it('matches the UTC day for UTC', () => {
      expect(localDayCompact('UTC', lateUtc)).toBe('20261001');
    });
  });

  // --- authenticate ---

  describe('authenticate()', () => {
    it('resolves the region, logs in with an md5-hashed password and a lowercased region code, and stores the session token', async () => {
      mockAuthFlow();

      await api.authenticate();

      const loginCall = mock.history.post.find(req => req.url === `${US_BASE_URL}user/login`);
      expect(loginCall).toBeDefined();
      const body = new URLSearchParams(loginCall!.data as string);
      expect(body.get('username')).toBe('test@example.com');
      // md5('secret')
      expect(body.get('password')).toBe('5ebe2294ecd0e0f08eab7690d2a6ee69');
      expect(body.get('region')).toBe('us');
    });

    it('does not re-authenticate while the session token is still fresh', async () => {
      mockAuthFlow();

      await api.authenticate();
      await api.authenticate();

      const loginCalls = mock.history.post.filter(req => req.url === `${US_BASE_URL}user/login`);
      expect(loginCalls).toHaveLength(1);
    });

    it('routes China to the fixed CN base URL while still using the (lowercased) id from the region list', async () => {
      const cnApi = new PetkitCloudAPI(
        { email: 'test@example.com', password: 'secret', region: 'China' },
        { retryDelays: [0, 0, 0] }
      );
      mock.onPost(REGION_SERVER_URL).reply(200, MOCK_REGION_LIST);
      mock.onPost(`${CN_BASE_URL}user/login`).reply(200, MOCK_LOGIN_RESPONSE);
      mock.onPost(`${CN_BASE_URL}group/family/list`).reply(200, MOCK_GROUP_LIST);

      await cnApi.authenticate();

      const loginCall = mock.history.post.find(req => req.url === `${CN_BASE_URL}user/login`);
      expect(loginCall).toBeDefined();
      const body = new URLSearchParams(loginCall!.data as string);
      expect(body.get('region')).toBe('cn');
    });

    it('throws for an unrecognized region name', async () => {
      mock.onPost(REGION_SERVER_URL).reply(200, MOCK_REGION_LIST);
      const badApi = new PetkitCloudAPI(
        { email: 'test@example.com', password: 'secret', region: 'Narnia' },
        { retryDelays: [0, 0, 0] }
      );

      await expect(badApi.authenticate()).rejects.toThrow(/Narnia/);
    });
  });

  // --- session caching ---

  describe('session caching', () => {
    function writeSession(id: string, expiresAt: number): void {
      fs.writeFileSync(sessionFile, JSON.stringify({ id, expiresAt }));
    }

    function loginCalls(): any[] {
      return mock.history.post.filter(req => req.url === `${US_BASE_URL}user/login`);
    }

    it('reuses a saved session instead of logging in again', async () => {
      writeSession('saved-token', Date.now() + 3600_000);
      mock.onPost(REGION_SERVER_URL).reply(200, MOCK_REGION_LIST);
      mock.onPost(`${US_BASE_URL}group/family/list`).reply(200, MOCK_GROUP_LIST);
      mock.onPost(`${US_BASE_URL}user/login`).reply(500);

      await api.authenticate();

      expect(loginCalls()).toHaveLength(0);
      const groupCall = mock.history.post.find(req => req.url === `${US_BASE_URL}group/family/list`);
      expect(groupCall?.headers?.['X-Session']).toBe('saved-token');
    });

    it('saves the session to disk after a password login', async () => {
      mockAuthFlow();

      await api.authenticate();

      expect(JSON.parse(fs.readFileSync(sessionFile, 'utf8'))).toEqual({
        id: 'mock-session-token',
        expiresAt: expect.any(Number),
      });
    });

    it('falls back to a password login when the saved session expired', async () => {
      writeSession('stale-token', Date.now() - 1000);
      mockAuthFlow();

      await api.authenticate();

      expect(loginCalls()).toHaveLength(1);
      expect(JSON.parse(fs.readFileSync(sessionFile, 'utf8')).id).toBe('mock-session-token');
    });

    it('falls back to a password login when the server rejects the saved session', async () => {
      writeSession('dead-token', Date.now() + 3600_000);
      mock.onPost(REGION_SERVER_URL).reply(200, MOCK_REGION_LIST);
      mock.onPost(`${US_BASE_URL}group/family/list`).replyOnce(200, {
        error: { code: 5, msg: 'Session expired' },
      });
      mock.onPost(`${US_BASE_URL}group/family/list`).reply(200, MOCK_GROUP_LIST);
      mock.onPost(`${US_BASE_URL}user/login`).reply(200, MOCK_LOGIN_RESPONSE);

      await api.authenticate();

      expect(loginCalls()).toHaveLength(1);
      expect(JSON.parse(fs.readFileSync(sessionFile, 'utf8')).id).toBe('mock-session-token');
    });
  });

  // --- getFeeders ---

  describe('getFeeders()', () => {
    it('discovers D4 feeders across the account\'s groups, maps their live state, and ignores other device types', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, MOCK_DEVICE_ROSTER);
      mock.onPost(`${US_BASE_URL}d4/device_detail`).reply(200, MOCK_FEEDER_DETAIL);

      const feeders = await api.getFeeders();

      expect(feeders).toEqual([{
        id: 100,
        type: 'd4',
        name: 'Solo',
        serialNumber: '20260627G10283',
        firmware: '1.267',
        desc: 'Next Dispense: 17:30',
        settings: { manualLock: 0, lightMode: 1, feedSound: 1, foodWarn: 0 },
        state: {
          food: 1, error: null, batteryPower: 0, batteryStatus: 0, desiccantLeftDays: 27, feeding: 0,
          feedState: {
            realAmountTotal: 50, planAmountTotal: 60, addAmountTotal: 10, planRealAmountTotal: 40,
            times: 3, feedTimes: { '24300': 1, '43200': 1, '63000': 3, '82800': 3 },
          },
        },
        feedPlan: [
          {
            repeats: 1,
            suspended: 0,
            meals: [
              { time: 24300, amount: 20, name: 'Breakfast' },
              { time: 63000, amount: 10, name: 'Dinner' },
            ],
          },
          {
            repeats: 2,
            suspended: 1,
            meals: [{ time: 43200, amount: 30, name: 'Lunch' }],
          },
          { repeats: 3, suspended: 0, meals: [] },
        ],
        feedPlanToday: [],
      }]);
      const detailCall = mock.history.post.find(req => req.url === `${US_BASE_URL}d4/device_detail`);
      expect(new URLSearchParams(detailCall!.data as string).get('id')).toBe('100');
    });

    it('returns an empty feed plan when the feeder has none configured', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, MOCK_DEVICE_ROSTER);
      const { multiFeedItem, ...detailWithoutPlan } = MOCK_FEEDER_DETAIL.result;
      mock.onPost(`${US_BASE_URL}d4/device_detail`).reply(200, { result: detailWithoutPlan });

      const feeders = await api.getFeeders();

      expect(feeders[0].feedPlan).toEqual([]);
      expect(feeders[0].feedPlanToday).toEqual([]);
    });

    it('uses the real clock when none is injected', async () => {
      api = new PetkitCloudAPI({ ...credentials(), timezone: 'UTC' }, { retryDelays: [0, 0, 0] });
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, MOCK_DEVICE_ROSTER);
      mock.onPost(`${US_BASE_URL}d4/device_detail`).reply(200, MOCK_FEEDER_DETAIL);

      const feeders = await api.getFeeders();

      const expected = localWeekdayRepeats('UTC') === 1
        ? [{ time: 24300, amount: 20, name: 'Breakfast' }, { time: 63000, amount: 10, name: 'Dinner' }]
        : [];
      expect(feeders[0].feedPlanToday).toEqual(expected);
    });

    it("picks today's meals from the plan using the configured timezone's weekday", async () => {
      // Saturday 23:30 UTC is already Sunday (repeats 1) in Amsterdam.
      api = new PetkitCloudAPI(
        { ...credentials(), timezone: 'Europe/Amsterdam' },
        { retryDelays: [0, 0, 0], now: () => new Date('2026-10-03T23:30:00Z') },
      );
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, MOCK_DEVICE_ROSTER);
      mock.onPost(`${US_BASE_URL}d4/device_detail`).reply(200, MOCK_FEEDER_DETAIL);

      const feeders = await api.getFeeders();

      expect(feeders[0].feedPlanToday).toEqual([
        { time: 24300, amount: 20, name: 'Breakfast' },
        { time: 63000, amount: 10, name: 'Dinner' },
      ]);
    });
  });

  // --- saveFeedPlan ---

  describe('saveFeedPlan()', () => {
    it('posts the whole weekly plan to d4/saveFeed in the shape device_detail returns it', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}d4/saveFeed`).reply(200, { result: 'success' });

      await api.saveFeedPlan(100, [
        {
          repeats: 1,
          suspended: 0,
          meals: [
            { time: 24300, amount: 20, name: 'Breakfast' },
            { time: 63000, amount: 10, name: 'Dinner' },
          ],
        },
        { repeats: 2, suspended: 1, meals: [] },
      ]);

      const call = mock.history.post.find(req => req.url === `${US_BASE_URL}d4/saveFeed`);
      const body = new URLSearchParams(call!.data as string);
      expect(body.get('deviceId')).toBe('100');
      expect(JSON.parse(body.get('feedDailyList')!)).toEqual([
        {
          repeats: 1,
          suspended: 0,
          items: [
            { id: '24300', time: 24300, amount: 20, name: 'Breakfast' },
            { id: '63000', time: 63000, amount: 10, name: 'Dinner' },
          ],
        },
        { repeats: 2, suspended: 1, items: [] },
      ]);
    });
  });

  // --- feedNow ---

  describe('feedNow()', () => {
    it('rejects a portion count the model cannot express without making a network call', async () => {
      mockAuthFlow();
      mockRoster();

      // The D4 takes 10/20/30/40/50 raw units, i.e. at most 5 portions.
      await expect(api.feedNow(100, 6)).rejects.toThrow(/only accepts these amounts/);
      await expect(api.feedNow(100, 0)).rejects.toThrow(/between 1 and 10/);
      expect(mock.history.post.filter(req => req.url?.includes('saveDailyFeed'))).toHaveLength(0);
    });

    it('turns portions into the raw amount the D4 expects', async () => {
      mockAuthFlow();
      mockRoster();
      mock.onPost(`${US_BASE_URL}d4/saveDailyFeed`).reply(200, { result: {} });

      await api.feedNow(100, 2);

      const feedCall = mock.history.post.find(req => req.url === `${US_BASE_URL}d4/saveDailyFeed`);
      const body = new URLSearchParams(feedCall!.data as string);
      expect(body.get('amount')).toBe('20');
      expect(body.get('deviceId')).toBe('100');
      expect(body.get('time')).toBe('-1');
    });

    it('resolves a d4h feeder from the roster instead of defaulting to d4', async () => {
      // Regression test for the live 703 "Device not found": in a fresh process the
      // device-type cache is empty, so feedNow used to post to d4/saveDailyFeed for
      // every feeder, and the cloud rejected it for a SOLO (d4h). The type must come
      // from the roster when the feeder was never listed.
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, {
        result: { devices: [{ id: 300, type: 'D4H' }], hasRelay: false },
      });
      mock.onPost(`${US_BASE_URL}d4h/device_detail`).reply(200, { result: { state: {} } });
      mock.onPost(`${US_BASE_URL}d4h/saveDailyFeed`).reply(200, { result: {} });

      await api.feedNow(300, 1);

      expect(mock.history.post.filter(req => req.url === `${US_BASE_URL}d4/saveDailyFeed`)).toHaveLength(0);
      const feedCall = mock.history.post.find(req => req.url === `${US_BASE_URL}d4h/saveDailyFeed`);
      expect(feedCall).toBeDefined();
      const body = new URLSearchParams(feedCall!.data as string);
      expect(body.get('deviceId')).toBe('300');
      expect(body.get('amount')).toBe('10');
    });

    it('throws a clear error when the feeder is not in the roster at all', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, {
        result: { devices: [{ id: 100, type: 'D4' }], hasRelay: false },
      });

      await expect(api.feedNow(999, 1)).rejects.toThrow(/not a feeder in this account's roster/);
      expect(mock.history.post.filter(req => req.url?.includes('saveDailyFeed'))).toHaveLength(0);
    });
  });

  // --- updateFeederSetting ---

  describe('updateFeederSetting()', () => {
    it('sends the setting as a JSON-encoded kv pair', async () => {
      mockAuthFlow();
      mockRoster();
      mock.onPost(`${US_BASE_URL}d4/updateSettings`).reply(200, { result: {} });

      await api.updateFeederSetting(100, 'manualLock', 1);

      const call = mock.history.post.find(req => req.url === `${US_BASE_URL}d4/updateSettings`);
      const body = new URLSearchParams(call!.data as string);
      expect(body.get('id')).toBe('100');
      expect(JSON.parse(body.get('kv')!)).toEqual({ manualLock: 1 });
    });
  });

  describe('resetFeederDesiccant()', () => {
    it('posts deviceId to the desiccantReset endpoint', async () => {
      mockAuthFlow();
      mockRoster();
      mock.onPost(`${US_BASE_URL}d4/desiccantReset`).reply(200, { result: {} });

      await api.resetFeederDesiccant(100);

      const call = mock.history.post.find(req => req.url === `${US_BASE_URL}d4/desiccantReset`);
      expect(call).toBeDefined();
      const body = new URLSearchParams(call!.data as string);
      expect(body.get('deviceId')).toBe('100');
    });
  });

  // --- litter box listing ---

  describe('getLitterBoxes()', () => {
    const T6_ROSTER = {
      result: { devices: [{ id: 400, type: 'T6' }], hasRelay: false },
    };
    const T6_DETAIL = {
      result: {
        id: 400,
        name: 'Litter ULTRA',
        sn: '20241223T60061',
        firmware: '966',
        packageUsedCount: 9,
        packageTotalCount: 22,
        state: {
          boxFull: false, sandLack: false, liquidLack: false, liquidEmpty: false,
          lowPower: false, petError: false, frequentRestroom: 0,
          sandPercent: 100, sandWeight: 6534, purificationLeftDays: 60,
          wifi: { rsq: -27 },
          workState: { workMode: 0, workReason: 2, workProcess: 10, stopTime: 600 },
        },
      },
    };

    it('maps workState when the box is working', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, T6_ROSTER);
      mock.onPost(`${US_BASE_URL}t6/device_detail`).reply(200, T6_DETAIL);

      const boxes = await api.getLitterBoxes();

      expect(boxes[0].state.workState).toEqual({ workMode: 0, workReason: 2, workProcess: 10, stopTime: 600 });
    });

    it('maps workState as null when the box is idle', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, T6_ROSTER);
      const { workState, ...stateWithoutWork } = T6_DETAIL.result.state;
      mock.onPost(`${US_BASE_URL}t6/device_detail`).reply(200, {
        result: { ...T6_DETAIL.result, state: stateWithoutWork },
      });

      const boxes = await api.getLitterBoxes();

      expect(boxes[0].state.workState).toBeNull();
    });
  });

  // --- litter box control ---

  describe('litter box control', () => {
    const T6_ROSTER = {
      result: { devices: [{ id: 400, type: 'T6' }], hasRelay: false },
    };

    it('starts a cleaning cycle on a T6 resolved from the roster', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, T6_ROSTER);
      mock.onPost(`${US_BASE_URL}t6/controlDevice`).reply(200, { result: {} });

      await api.cleanLitterBox(400);

      const call = mock.history.post.find(req => req.url === `${US_BASE_URL}t6/controlDevice`);
      expect(call).toBeDefined();
      const body = new URLSearchParams(call!.data as string);
      expect(body.get('id')).toBe('400');
      expect(JSON.parse(body.get('kv')!)).toEqual({ start_action: 0 });
      expect(body.get('type')).toBe('start');
    });

    it('levels the litter with start_action 4', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, T6_ROSTER);
      mock.onPost(`${US_BASE_URL}t6/controlDevice`).reply(200, { result: {} });

      await api.levelLitterBox(400);

      const call = mock.history.post.find(req => req.url === `${US_BASE_URL}t6/controlDevice`);
      expect(call).toBeDefined();
      const body = new URLSearchParams(call!.data as string);
      expect(body.get('id')).toBe('400');
      expect(JSON.parse(body.get('kv')!)).toEqual({ start_action: 4 });
      expect(body.get('type')).toBe('start');
    });

    it('updates one setting via t6/updateSettings', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, T6_ROSTER);
      mock.onPost(`${US_BASE_URL}t6/updateSettings`).reply(200, { result: {} });

      await api.updateLitterSettings(400, 'volume', 4);

      const call = mock.history.post.find(req => req.url === `${US_BASE_URL}t6/updateSettings`);
      expect(call).toBeDefined();
      const body = new URLSearchParams(call!.data as string);
      expect(body.get('id')).toBe('400');
      expect(JSON.parse(body.get('kv')!)).toEqual({ volume: 4 });
    });

    it('pauses the running operation with stop_action and its workMode', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, T6_ROSTER);
      mock.onPost(`${US_BASE_URL}t6/device_detail`).reply(200, {
        result: { state: { workState: { workMode: 4, workReason: 2, workProcess: 10, stopTime: 600 } } },
      });
      mock.onPost(`${US_BASE_URL}t6/controlDevice`).reply(200, { result: {} });

      await api.pauseLitterBox(400);

      const call = mock.history.post.find(req => req.url === `${US_BASE_URL}t6/controlDevice`);
      expect(call).toBeDefined();
      const body = new URLSearchParams(call!.data as string);
      expect(JSON.parse(body.get('kv')!)).toEqual({ stop_action: 4 });
      expect(body.get('type')).toBe('stop');
    });

    it('resumes the running operation with continue_action and its workMode', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, T6_ROSTER);
      mock.onPost(`${US_BASE_URL}t6/device_detail`).reply(200, {
        result: { state: { workState: { workMode: 4, workReason: 2, workProcess: 10, stopTime: 600 } } },
      });
      mock.onPost(`${US_BASE_URL}t6/controlDevice`).reply(200, { result: {} });

      await api.resumeLitterBox(400);

      const call = mock.history.post.find(req => req.url === `${US_BASE_URL}t6/controlDevice`);
      expect(call).toBeDefined();
      const body = new URLSearchParams(call!.data as string);
      expect(JSON.parse(body.get('kv')!)).toEqual({ continue_action: 4 });
      expect(body.get('type')).toBe('continue');
    });

    it('cancels the running operation with end_action and its workMode', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, T6_ROSTER);
      mock.onPost(`${US_BASE_URL}t6/device_detail`).reply(200, {
        result: { state: { workState: { workMode: 4, workReason: 2, workProcess: 10, stopTime: 600 } } },
      });
      mock.onPost(`${US_BASE_URL}t6/controlDevice`).reply(200, { result: {} });

      await api.cancelLitterBox(400);

      const call = mock.history.post.find(req => req.url === `${US_BASE_URL}t6/controlDevice`);
      expect(call).toBeDefined();
      const body = new URLSearchParams(call!.data as string);
      expect(JSON.parse(body.get('kv')!)).toEqual({ end_action: 4 });
      expect(body.get('type')).toBe('end');
    });

    it('refuses to pause when the box is idle', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, T6_ROSTER);
      mock.onPost(`${US_BASE_URL}t6/device_detail`).reply(200, {
        result: { state: {} },
      });

      await expect(api.pauseLitterBox(400)).rejects.toThrow(/not currently running/);
      expect(mock.history.post.find(req => req.url === `${US_BASE_URL}t6/controlDevice`)).toBeUndefined();
    });

    it('powers the box off and on with power_action 0/1', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, T6_ROSTER);
      mock.onPost(`${US_BASE_URL}t6/controlDevice`).reply(200, { result: {} });

      await api.powerLitterBox(400, false);
      await api.powerLitterBox(400, true);

      const calls = mock.history.post.filter(req => req.url === `${US_BASE_URL}t6/controlDevice`);
      expect(calls).toHaveLength(2);
      expect(JSON.parse(new URLSearchParams(calls[0].data as string).get('kv')!)).toEqual({ power_action: 0 });
      expect(new URLSearchParams(calls[0].data as string).get('type')).toBe('power');
      expect(JSON.parse(new URLSearchParams(calls[1].data as string).get('kv')!)).toEqual({ power_action: 1 });
      expect(new URLSearchParams(calls[1].data as string).get('type')).toBe('power');
    });

    it('throws a clear error when the device is not a litter box', async () => {
      mockAuthFlow();
      mockRoster(); // D4 feeder + W5 fountain only

      await expect(api.cleanLitterBox(100)).rejects.toThrow(/not a litter box in this account's roster/);
      expect(mock.history.post.filter(req => req.url?.includes('controlDevice'))).toHaveLength(0);
    });

    it('resets the N60 purification counter on a T6', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, T6_ROSTER);
      mock.onPost(`${US_BASE_URL}t6/purificationReset`).reply(200, { result: {} });

      await api.resetLitterPurification(400);

      const call = mock.history.post.find(req => req.url === `${US_BASE_URL}t6/purificationReset`);
      expect(call).toBeDefined();
      expect(new URLSearchParams(call!.data as string).get('deviceId')).toBe('400');
    });

    it('refuses the purification reset on a T5 without calling the endpoint', async () => {
      mockAuthFlow();
      mock.onPost(`${US_BASE_URL}discovery/device_roster_v2`).reply(200, {
        result: { devices: [{ id: 401, type: 'T5' }], hasRelay: false },
      });

      await expect(api.resetLitterPurification(401)).rejects.toThrow(/Only T6\/T7/);
      expect(mock.history.post.filter(req => req.url?.includes('purificationReset'))).toHaveLength(0);
    });
  });

  // --- skip / restore scheduled feed ---

  describe.each([
    ['skipScheduledFeed', 'removeDailyFeed'],
    ['restoreScheduledFeed', 'restoreDailyFeed'],
  ] as const)('%s()', (method, endpoint) => {
    it(`posts to d4/${endpoint} with the feed id as "s" + seconds since midnight`, async () => {
      mockAuthFlow();
      mockRoster();
      mock.onPost(`${US_BASE_URL}d4/${endpoint}`).reply(200, { result: {} });

      await api[method](100, 24300);

      const call = mock.history.post.find(req => req.url === `${US_BASE_URL}d4/${endpoint}`);
      const body = new URLSearchParams(call!.data as string);
      expect(body.get('deviceId')).toBe('100');
      expect(body.get('id')).toBe('s24300');
      expect(body.get('day')).toMatch(/^\d{8}$/);
    });

    it('sends the day in the configured timezone rather than UTC', async () => {
      jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
      jest.setSystemTime(new Date('2026-10-01T23:30:00Z'));
      try {
        const amsterdamApi = new PetkitCloudAPI({ ...credentials(), timezone: 'Europe/Amsterdam' }, { retryDelays: [0, 0, 0] });
        mockAuthFlow();
        mockRoster();
        mock.onPost(`${US_BASE_URL}d4/${endpoint}`).reply(200, { result: {} });

        await amsterdamApi[method](100, 24300);

        const call = mock.history.post.find(req => req.url === `${US_BASE_URL}d4/${endpoint}`);
        expect(new URLSearchParams(call!.data as string).get('day')).toBe('20261002');
      } finally {
        jest.useRealTimers();
      }
    });

    it('rejects a feed time outside a single day without making a network call', async () => {
      mockAuthFlow();

      await expect(api[method](100, 86400)).rejects.toThrow(/feed time/i);
      expect(mock.history.post.filter(req => req.url?.includes(endpoint))).toHaveLength(0);
    });
  });

  // --- error handling ---

  describe('error handling', () => {
    it('re-authenticates and retries once on a session-expired error (code 5)', async () => {
      mockAuthFlow();
      mockRoster();
      let feedAttempts = 0;
      mock.onPost(`${US_BASE_URL}d4/saveDailyFeed`).reply(() => {
        feedAttempts++;
        if (feedAttempts === 1) {
          return [200, { error: { code: 5, msg: 'Login session expired.' } }];
        }
        return [200, { result: {} }];
      });

      await api.feedNow(100, 1);

      expect(feedAttempts).toBe(2);
      const loginCalls = mock.history.post.filter(req => req.url === `${US_BASE_URL}user/login`);
      expect(loginCalls).toHaveLength(2);
    });

    it('retries with backoff on a server-busy error (code 1) and eventually succeeds', async () => {
      mockAuthFlow();
      mockRoster();
      let feedAttempts = 0;
      mock.onPost(`${US_BASE_URL}d4/saveDailyFeed`).reply(() => {
        feedAttempts++;
        if (feedAttempts < 3) {
          return [200, { error: { code: 1, msg: 'PetKit servers are busy.' } }];
        }
        return [200, { result: {} }];
      });

      await api.feedNow(100, 1);

      expect(feedAttempts).toBe(3);
    });

    it('does not retry on a bad-credentials error (code 122)', async () => {
      mock.onPost(REGION_SERVER_URL).reply(200, MOCK_REGION_LIST);
      mock.onPost(`${US_BASE_URL}user/login`).reply(200, { error: { code: 122, msg: 'bad creds' } });

      await expect(api.authenticate()).rejects.toThrow(/122/);

      const loginCalls = mock.history.post.filter(req => req.url === `${US_BASE_URL}user/login`);
      expect(loginCalls).toHaveLength(1);
    });

    it('actually waits between retries when a non-zero delay is configured', async () => {
      const delayedApi = new PetkitCloudAPI(credentials(), { retryDelays: [20] });
      mock.onPost(REGION_SERVER_URL).reply(200, MOCK_REGION_LIST);
      mock.onPost(`${US_BASE_URL}user/login`).reply(200, MOCK_LOGIN_RESPONSE);
      mock.onPost(`${US_BASE_URL}group/family/list`).reply(200, MOCK_GROUP_LIST);
      mockRoster();
      let feedAttempts = 0;
      mock.onPost(`${US_BASE_URL}d4/saveDailyFeed`).reply(() => {
        feedAttempts++;
        if (feedAttempts === 1) {
          return [200, { error: { code: 1, msg: 'PetKit servers are busy.' } }];
        }
        return [200, { result: {} }];
      });

      const start = Date.now();
      await delayedApi.feedNow(100, 1);

      expect(Date.now() - start).toBeGreaterThanOrEqual(15);
      expect(feedAttempts).toBe(2);
    });

    it('retries on a network error and eventually throws once retries are exhausted', async () => {
      mockAuthFlow();
      mockRoster();
      mock.onPost(`${US_BASE_URL}d4/saveDailyFeed`).networkError();

      await expect(api.feedNow(100, 1)).rejects.toThrow();

      const feedCalls = mock.history.post.filter(req => req.url === `${US_BASE_URL}d4/saveDailyFeed`);
      // 1 initial attempt + 3 configured retryDelays
      expect(feedCalls).toHaveLength(4);
    });
  });
});
