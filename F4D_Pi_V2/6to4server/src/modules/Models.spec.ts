/* eslint-disable @typescript-eslint/camelcase */
/*
 * Packing A, PR 1 (the server): tests T3 (i) to (iv) of the plan
 * ops/research/packing-a-plan-2026-12-28/PACKING-A-PLAN-2026-12-28.md, section 6.
 *
 * Testability by mocks, not a module split: dotenv (Models.ts loads /home/pi/6to4/.env at import),
 * the InfluxDB client (only the InfluxDB class; the real Point is kept, so the line protocol is the real one),
 * ./LocalMongoHandler (connects to Mongo at import) and ./DB (writes to Influx). Models.ts and pkgHandler.ts run
 * unchanged, so the same spec also runs against the e17ab675 source (the negative control and the golden).
 *
 * The JSON records are the text the BER prints on its serial line, parsed as from6to4.ts does (JSON.parse):
 * - BASE76_HIT1 and BASE76_HIT2: BER case 76 at field-4d/IoT 7fe581df (print_payload_as_json, keys of ber.h:150-170)
 *   applied to the recorded vectors hit1 and hit2 (imf4d docs/bench/run-2026-12-26-main-bench/reads/decode-read-1.txt:5,7).
 * - ADV16: BER case 16 at 7fe581df (ber.c:407-431), synthetic values.
 * - PACKED_*: RECONSTRUCTION. The packed BER path does not exist yet (PR 2). Its keys are the plan's section 4.2:
 *   case 76's 19 keys, then for layout 2 the three iis3dhhc_*_acceleration keys in mg, then for T = 1 case 16's
 *   co2_ppm, air_velocity and vbat_mv, in one record.
 */
jest.mock('dotenv', () => ({ config: jest.fn() }));
jest.mock('@influxdata/influxdb-client', () => {
  const actual = jest.requireActual('@influxdata/influxdb-client');
  return { ...actual, InfluxDB: jest.fn() };
});
const LLA = 'fd00::212:4b00:1ca1:9c84';
jest.mock('./LocalMongoHandler', () => ({
  getExpNameByLLA: jest.fn(),
  activeSensorsInfo: [{ LLA: 'fd00::212:4b00:1ca1:9c84', collectionName: 'exp_1_packing' }],
  PackageToSendMongo: jest.fn(async () => undefined),
  updateActiveSensorsInfo: jest.fn(async () => undefined),
}));
jest.mock('./DB', () => ({ saveToBlackBox: jest.fn() }));

const BASE19_HIT1 = `    "bmp_390_u18_pressure":999.5385,
    "bmp_390_u18_temperature":20.91,
    "bmp_390_u19_pressure":999.5680,
    "bmp_390_u19_temperature":21.88,
    "hdc_2010_u13_temperature":21.57,
    "hdc_2010_u13_humidity":58.67,
    "hdc_2010_u16_temperature":23.38,
    "hdc_2010_u16_humidity":53.38,
    "hdc_2010_u17_temperature":22.31,
    "hdc_2010_u17_humidity":56.84,
    "opt_3001_u1_light_intensity":12.20,
    "opt_3001_u2_light_intensity":11.56,
    "opt_3001_u3_light_intensity":11.72,
    "opt_3001_u4_light_intensity":11.86,
    "opt_3001_u5_light_intensity":12.18,
    "ztp_315_object_temperature":101.40,
    "ztp_315_ambient_temperature":105.29,
    "batmon_battery_voltage":3292,
    "package_number":1`;
const BASE19_HIT2 = `    "bmp_390_u18_pressure":999.5283,
    "bmp_390_u18_temperature":20.91,
    "bmp_390_u19_pressure":999.5736,
    "bmp_390_u19_temperature":21.93,
    "hdc_2010_u13_temperature":21.53,
    "hdc_2010_u13_humidity":58.61,
    "hdc_2010_u16_temperature":23.39,
    "hdc_2010_u16_humidity":53.27,
    "hdc_2010_u17_temperature":22.35,
    "hdc_2010_u17_humidity":56.68,
    "opt_3001_u1_light_intensity":12.36,
    "opt_3001_u2_light_intensity":12.18,
    "opt_3001_u3_light_intensity":11.88,
    "opt_3001_u4_light_intensity":12.02,
    "opt_3001_u5_light_intensity":12.27,
    "ztp_315_object_temperature":100.81,
    "ztp_315_ambient_temperature":104.92,
    "batmon_battery_voltage":3292,
    "package_number":2`;
const rec = (body: string): any => JSON.parse(`{\n    "ipv6":"${LLA}",\n${body}\n}`);

const BASE76_HIT1 = rec(BASE19_HIT1);
const BASE76_HIT2 = rec(BASE19_HIT2);
const ADV16 = rec(`    "co2_ppm":412,
    "air_velocity":1.23,
    "vbat_mv":3010,
    "package_number":7`);
const TAIL = `,
    "co2_ppm":412,
    "air_velocity":1.23,
    "vbat_mv":3010`;
const ACCEL = `,
    "iis3dhhc_x_acceleration":12.312,
    "iis3dhhc_y_acceleration":-3.040,
    "iis3dhhc_z_acceleration":998.716`;
const PACKED_L1_TAIL = rec(BASE19_HIT1 + TAIL); // 50 B, layout 1 + tail
const PACKED_L1_HIT2 = rec(BASE19_HIT2); // 44 B, layout 1, no tail
const PACKED_L2 = rec(BASE19_HIT1 + ACCEL); // 50 B, layout 2, no tail

// Line protocol to { measurement and tags, fields, timestamp }
const parseLine = (line: string): { head: string; fields: { [k: string]: string }; ts: string } => {
  const [head, fieldText, ts] = line.split(' ');
  const fields: { [k: string]: string } = {};
  for (const kv of fieldText.split(',')) {
    const i = kv.indexOf('=');
    fields[kv.slice(0, i)] = kv.slice(i + 1);
  }
  return { head, fields, ts };
};

/*
 * One 3-minute window through the real pkgHandler: each record goes through Package() and the same
 * new-SP / new-package / merge calls as from6to4.ts:346 and :361-365, then syncPackets() runs the window end.
 * Returns the merged record handed to Mongo and the Influx line of the Point handed to saveToBlackBox.
 */
const runWindow = async (records: any[]): Promise<{ merged: any; line: string }> => {
  jest.resetModules();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const Models = require('./Models');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const ph = require('./pkgHandler');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mongo = require('./LocalMongoHandler');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const db = require('./DB');
  for (const r of records) {
    const Packet = Models.Package(r);
    if (ph.isNewSP(Packet.ADDR)) {
      ph.addNewSP(Packet);
    } else if (ph.isNewPackage(Packet.ADDR, Packet.NUM)) {
      ph.updateNewPackage(Packet);
    }
  }
  await ph.syncPackets();
  expect(mongo.PackageToSendMongo).toHaveBeenCalledTimes(1);
  expect(db.saveToBlackBox).toHaveBeenCalledTimes(1);
  const merged = mongo.PackageToSendMongo.mock.calls[0][0];
  const points = db.saveToBlackBox.mock.calls[0][0];
  expect(points).toHaveLength(1);
  return { merged: JSON.parse(JSON.stringify(merged)), line: points[0].toLineProtocol() };
};

// The windows of today's traffic (BER cases 76 and 16), for the golden
const TODAY_WINDOWS: { [name: string]: any[] } = {
  base76_then_adv16: [BASE76_HIT1, ADV16],
  adv16_then_base76: [ADV16, BASE76_HIT1],
  base76_then_base76: [BASE76_HIT1, BASE76_HIT2],
  base76_only: [BASE76_HIT1],
  adv16_only: [ADV16],
};

/*
 * GOLDEN: generated by this spec in GOLDEN_GEN=1 mode on a clean checkout of field-4d/cloud e17ab675
 * (F4D_Pi_V2/6to4server/src at e17ab675, this spec copied in with an empty GOLDEN); the generation log is in the PR body.
 * It records two defects of e17ab675 kept here on purpose: base76_then_adv16 loses battery (the co2 branch copies an
 * undefined obj.battery over it), and the Point carries no HDC2010 or OPT3001 field (PackageToSend writes none).
 */
const GOLDEN: { [name: string]: { merged: any; line: string } } = {
  "base76_then_adv16": {
    "merged": {
      "ipv6": "fd00::212:4b00:1ca1:9c84",
      "bmp_390_u18_pressure": 999.5385,
      "bmp_390_u18_temperature": 20.91,
      "bmp_390_u19_pressure": 999.568,
      "bmp_390_u19_temperature": 21.88,
      "hdc_2010_u13_temperature": 21.57,
      "hdc_2010_u13_humidity": 58.67,
      "hdc_2010_u16_temperature": 23.38,
      "hdc_2010_u16_humidity": 53.38,
      "hdc_2010_u17_temperature": 22.31,
      "hdc_2010_u17_humidity": 56.84,
      "opt_3001_u1_light_intensity": 12.2,
      "opt_3001_u2_light_intensity": 11.56,
      "opt_3001_u3_light_intensity": 11.72,
      "opt_3001_u4_light_intensity": 11.86,
      "opt_3001_u5_light_intensity": 12.18,
      "batmon_battery_voltage": 3292,
      "ztp_315_ambient_temperature": 105.29,
      "ztp_315_object_temperature": 101.4,
      "co2_ppm": 412,
      "air_velocity": 1.23
    },
    "line": "fd00::212:4b00:1ca1:9c84,Exp_Name=exp_1_packing air_velocity=1.23,bmp_390_u18_pressure=999.5385,bmp_390_u18_temperature=20.91,bmp_390_u19_pressure=999.568,bmp_390_u19_temperature=21.88,buffer_number=1,co2_ppm=412,ztp_315_ambient_temperature=105.29,ztp_315_calibrated_temperature=0,ztp_315_emissivity=0,ztp_315_object_temperature=101.4,ztp_315_surface_temperature=0,ztp_315_temperature_offset=0,ztp_315_voltage_output=0 1798470060"
  },
  "adv16_then_base76": {
    "merged": {
      "ipv6": "fd00::212:4b00:1ca1:9c84",
      "co2_ppm": 412,
      "air_velocity": 1.23,
      "battery": 3292,
      "bmp_390_u18_pressure": 999.5385,
      "bmp_390_u18_temperature": 20.91,
      "bmp_390_u19_pressure": 999.568,
      "bmp_390_u19_temperature": 21.88,
      "hdc_2010_u13_temperature": 21.57,
      "hdc_2010_u13_humidity": 58.67,
      "hdc_2010_u16_temperature": 23.38,
      "hdc_2010_u16_humidity": 53.38,
      "hdc_2010_u17_temperature": 22.31,
      "hdc_2010_u17_humidity": 56.84,
      "opt_3001_u1_light_intensity": 12.2,
      "opt_3001_u2_light_intensity": 11.56,
      "opt_3001_u3_light_intensity": 11.72,
      "opt_3001_u4_light_intensity": 11.86,
      "opt_3001_u5_light_intensity": 12.18,
      "batmon_battery_voltage": 3292,
      "ztp_315_ambient_temperature": 105.29,
      "ztp_315_object_temperature": 101.4
    },
    "line": "fd00::212:4b00:1ca1:9c84,Exp_Name=exp_1_packing air_velocity=1.23,battery=3292,bmp_390_u18_pressure=999.5385,bmp_390_u18_temperature=20.91,bmp_390_u19_pressure=999.568,bmp_390_u19_temperature=21.88,buffer_number=1,co2_ppm=412,ztp_315_ambient_temperature=105.29,ztp_315_calibrated_temperature=0,ztp_315_emissivity=0,ztp_315_object_temperature=101.4,ztp_315_surface_temperature=0,ztp_315_temperature_offset=0,ztp_315_voltage_output=0 1798470060"
  },
  "base76_then_base76": {
    "merged": {
      "ipv6": "fd00::212:4b00:1ca1:9c84",
      "battery": 3292,
      "bmp_390_u18_pressure": 999.5283,
      "bmp_390_u18_temperature": 20.91,
      "bmp_390_u19_pressure": 999.5736,
      "bmp_390_u19_temperature": 21.93,
      "hdc_2010_u13_temperature": 21.53,
      "hdc_2010_u13_humidity": 58.61,
      "hdc_2010_u16_temperature": 23.39,
      "hdc_2010_u16_humidity": 53.27,
      "hdc_2010_u17_temperature": 22.35,
      "hdc_2010_u17_humidity": 56.68,
      "opt_3001_u1_light_intensity": 12.36,
      "opt_3001_u2_light_intensity": 12.18,
      "opt_3001_u3_light_intensity": 11.88,
      "opt_3001_u4_light_intensity": 12.02,
      "opt_3001_u5_light_intensity": 12.27,
      "batmon_battery_voltage": 3292,
      "ztp_315_ambient_temperature": 104.92,
      "ztp_315_object_temperature": 100.81
    },
    "line": "fd00::212:4b00:1ca1:9c84,Exp_Name=exp_1_packing battery=3292,bmp_390_u18_pressure=999.5283,bmp_390_u18_temperature=20.91,bmp_390_u19_pressure=999.5736,bmp_390_u19_temperature=21.93,buffer_number=1,ztp_315_ambient_temperature=104.92,ztp_315_calibrated_temperature=0,ztp_315_emissivity=0,ztp_315_object_temperature=100.81,ztp_315_surface_temperature=0,ztp_315_temperature_offset=0,ztp_315_voltage_output=0 1798470060"
  },
  "base76_only": {
    "merged": {
      "ipv6": "fd00::212:4b00:1ca1:9c84",
      "battery": 3292,
      "bmp_390_u18_pressure": 999.5385,
      "bmp_390_u18_temperature": 20.91,
      "bmp_390_u19_pressure": 999.568,
      "bmp_390_u19_temperature": 21.88,
      "hdc_2010_u13_temperature": 21.57,
      "hdc_2010_u13_humidity": 58.67,
      "hdc_2010_u16_temperature": 23.38,
      "hdc_2010_u16_humidity": 53.38,
      "hdc_2010_u17_temperature": 22.31,
      "hdc_2010_u17_humidity": 56.84,
      "opt_3001_u1_light_intensity": 12.2,
      "opt_3001_u2_light_intensity": 11.56,
      "opt_3001_u3_light_intensity": 11.72,
      "opt_3001_u4_light_intensity": 11.86,
      "opt_3001_u5_light_intensity": 12.18,
      "batmon_battery_voltage": 3292,
      "ztp_315_ambient_temperature": 105.29,
      "ztp_315_object_temperature": 101.4
    },
    "line": "fd00::212:4b00:1ca1:9c84,Exp_Name=exp_1_packing battery=3292,bmp_390_u18_pressure=999.5385,bmp_390_u18_temperature=20.91,bmp_390_u19_pressure=999.568,bmp_390_u19_temperature=21.88,buffer_number=1,ztp_315_ambient_temperature=105.29,ztp_315_calibrated_temperature=0,ztp_315_emissivity=0,ztp_315_object_temperature=101.4,ztp_315_surface_temperature=0,ztp_315_temperature_offset=0,ztp_315_voltage_output=0 1798470060"
  },
  "adv16_only": {
    "merged": {
      "ipv6": "fd00::212:4b00:1ca1:9c84",
      "co2_ppm": 412,
      "air_velocity": 1.23
    },
    "line": "fd00::212:4b00:1ca1:9c84,Exp_Name=exp_1_packing air_velocity=1.23,buffer_number=1,co2_ppm=412 1798470060"
  }
};

let logSpy: jest.SpyInstance;
beforeAll(() => {
  jest.useFakeTimers('modern');
  jest.setSystemTime(new Date('2026-12-28T15:01:30.000Z'));
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterAll(() => {
  logSpy.mockRestore();
  jest.useRealTimers();
});

describe('T3 packed base keys', () => {
  test('(i) a base + tail record gives a Package() record and a point with co2_ppm, air_velocity and vbat_mv', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Models = require('./Models');
    const p = Models.Package(PACKED_L1_TAIL);
    expect(p.DB.co2_ppm).toBe(412);
    expect(p.DB.air_velocity).toBe(1.23);
    expect(p.DB.vbat_mv).toBe(3010);
    expect(p.DB.bmp_390_u18_pressure).toBe(999.5385);
    expect(p.NUM).toBe(1);
    const { fields } = parseLine(Models.PackageToSend(p.DB, 1767020400, 1, 'exp_1_packing').Ready.toLineProtocol());
    expect(fields.co2_ppm).toBe('412');
    expect(fields.air_velocity).toBe('1.23');
    expect(fields.vbat_mv).toBe('3010');
    expect(fields.bmp_390_u18_pressure).toBe('999.5385');
  });

  test('(ii) base + tail then base only (a new package_number) in one window keeps co2_ppm in the merged record', async () => {
    const { merged, line } = await runWindow([PACKED_L1_TAIL, PACKED_L1_HIT2]);
    // the second record's base values win the merge ...
    expect(merged.bmp_390_u18_pressure).toBe(999.5283);
    expect(merged.hdc_2010_u13_temperature).toBe(21.53);
    // ... and the tail of the first record survives it
    expect(merged.co2_ppm).toBe(412);
    expect(merged.air_velocity).toBe(1.23);
    expect(merged.vbat_mv).toBe(3010);
    const { fields } = parseLine(line);
    expect(fields.co2_ppm).toBe('412');
    expect(fields.air_velocity).toBe('1.23');
    expect(fields.vbat_mv).toBe('3010');
    expect(fields.bmp_390_u18_pressure).toBe('999.5283');
  });

  if (process.env.GOLDEN_GEN) {
    test('GOLDEN_GEN: print the windows of today traffic', async () => {
      const out: { [name: string]: { merged: any; line: string } } = {};
      for (const name of Object.keys(TODAY_WINDOWS)) {
        out[name] = await runWindow(TODAY_WINDOWS[name]);
      }
      process.stdout.write('GOLDEN_BEGIN\n' + JSON.stringify(out, null, 2) + '\nGOLDEN_END\n');
    });
  }

  describe('(iii) today traffic (76-B and 16-B JSON) gives what e17ab675 gives, plus vbat_mv', () => {
    for (const name of Object.keys(TODAY_WINDOWS)) {
      test(name, async () => {
        const golden = GOLDEN[name];
        expect(golden).toBeDefined();
        const { merged, line } = await runWindow(TODAY_WINDOWS[name]);
        const got = parseLine(line);
        const want = parseLine(golden.line);
        const sentVbat = TODAY_WINDOWS[name].some(r => r.vbat_mv !== undefined);
        // vbat_mv is the one behaviour change on today's traffic: stored when a 16-B record was in the window
        if (sentVbat) {
          expect(got.fields.vbat_mv).toBe('3010');
          expect(merged.vbat_mv).toBe(3010);
        } else {
          expect(got.fields.vbat_mv).toBeUndefined();
          expect(merged.vbat_mv).toBeUndefined();
        }
        delete got.fields.vbat_mv;
        delete merged.vbat_mv;
        expect(got).toEqual(want);
        expect(merged).toEqual(golden.merged);
      });
    }
  });

  test('(iv) a set 2 record gives the three iis3dhhc acceleration fields and no zeros for absent ones', async () => {
    const { merged, line } = await runWindow([PACKED_L2]);
    expect(merged.iis3dhhc_x_acceleration).toBe(12.312);
    expect(merged.iis3dhhc_y_acceleration).toBe(-3.04);
    expect(merged.iis3dhhc_z_acceleration).toBe(998.716);
    const { fields } = parseLine(line);
    expect(fields.iis3dhhc_x_acceleration).toBe('12.312');
    expect(fields.iis3dhhc_y_acceleration).toBe('-3.04');
    expect(fields.iis3dhhc_z_acceleration).toBe('998.716');
    const iisKeys = Object.keys(fields).filter(k => k.startsWith('iis3dhhc_'));
    expect(iisKeys.sort()).toEqual(['iis3dhhc_x_acceleration', 'iis3dhhc_y_acceleration', 'iis3dhhc_z_acceleration']);
    // no tail in this record: no co2_ppm, air_velocity or vbat_mv
    expect(fields.co2_ppm).toBeUndefined();
    expect(fields.air_velocity).toBeUndefined();
    expect(fields.vbat_mv).toBeUndefined();
  });
});
