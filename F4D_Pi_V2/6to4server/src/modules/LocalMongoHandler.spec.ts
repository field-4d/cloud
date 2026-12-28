/* eslint-disable @typescript-eslint/camelcase */
/*
 * Packing A, PR 1 (the server), plan section 4.1: LocalMongoHandler's bsonData stores vbat_mv (null when absent).
 * Mocks: mongodb (a fake client and db that capture insertOne), dotenv and the InfluxDB class (Models.ts loads both at
 * import), ./pkgHandler (starts two intervals at import). PackageToSendMongo itself runs unchanged.
 */
jest.mock('dotenv', () => ({ config: jest.fn() }));
jest.mock('@influxdata/influxdb-client', () => {
  const actual = jest.requireActual('@influxdata/influxdb-client');
  return { ...actual, InfluxDB: jest.fn() };
});
jest.mock('./pkgHandler', () => ({ uploadToInflux: { value: false } }));

const mockInserted: any[] = [];
jest.mock('mongodb', () => {
  const experiment = {
    SensorData: { LLA: 'fd00::212:4b00:1ca1:9c84', Location: 'bench', coordinates: {}, Label: [], LabelOptions: [] },
    ExperimentData: { Exp_id: 1, Exp_name: 'packing' },
  };
  const db = {
    collection: () => ({
      findOne: async () => experiment,
      updateMany: async () => undefined,
      insertOne: async (doc: any) => {
        mockInserted.push(doc);
      },
    }),
  };
  class MongoClient {
    connect(): Promise<void> {
      return Promise.resolve();
    }
    db(): any {
      return db;
    }
  }
  return { MongoClient };
});

import { PackageToSendMongo } from './LocalMongoHandler';

const LLA = 'fd00::212:4b00:1ca1:9c84';

describe('bsonData vbat_mv', () => {
  beforeEach(() => {
    mockInserted.length = 0;
  });

  test('a record with vbat_mv stores it', async () => {
    await PackageToSendMongo({ ipv6: LLA, battery: 3292, co2_ppm: 412, air_velocity: 1.23, vbat_mv: 3010 } as any, 1798470060, 1, 'exp_1_packing');
    expect(mockInserted).toHaveLength(1);
    expect(mockInserted[0].SensorData.vbat_mv).toBe(3010);
    expect(mockInserted[0].SensorData.co2_ppm).toBe(412);
  });

  test('a record without vbat_mv stores null', async () => {
    await PackageToSendMongo({ ipv6: LLA, battery: 3292, bmp_390_u18_pressure: 999.5385 } as any, 1798470060, 1, 'exp_1_packing');
    expect(mockInserted).toHaveLength(1);
    expect(mockInserted[0].SensorData).toHaveProperty('vbat_mv', null);
  });
});
