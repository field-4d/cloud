"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.writeOptions = exports.Package = exports.PackageToSend = exports.BlackBox = exports.Conf = void 0;
/* eslint-disable @typescript-eslint/camelcase */
const influxdb_client_1 = require("@influxdata/influxdb-client");
const dotenv_1 = __importDefault(require("dotenv"));
// Load the environment variables from a custom .env file
dotenv_1.default.config({ path: '/home/pi/6to4/.env' });
// Get the InfluxDB credentials from the environment variables
const influxDBCredentials = {
    token: process.env.LOCAL_TOKEN,
    org: process.env.LOCAL_ORG,
    bucket: process.env.BUCKET_NAME,
    url: process.env.LOCAL_URL,
};
exports.Conf = {
    /*InfluxDB credentials */
    BlackBox: {
        token: influxDBCredentials.token || '',
        org: influxDBCredentials.org || '',
        bucket: influxDBCredentials.bucket || '',
        url: influxDBCredentials.url || '',
    },
    hujiCloud: {
        token: '',
        org: '',
        bucket: '',
        url: '',
    },
    Device_Owner: {
        Owner: process.env.Device_Owner,
    }
};
exports.BlackBox = new influxdb_client_1.InfluxDB({
    url: exports.Conf.BlackBox.url,
    token: exports.Conf.BlackBox.token,
});
// export const Cloud = new InfluxDB({
//   url: Conf.hujiCloud.url,
//   token: Conf.hujiCloud.token,
// });
// The IIS3DHHC keys of PackageObj, in the order PackageToSend wrote them
const IIS3DHHC_KEYS = [
    'iis3dhhc_x_acceleration',
    'iis3dhhc_y_acceleration',
    'iis3dhhc_z_acceleration',
    'iis3dhhc_temperature',
    'iis3dhhc_roll_angle',
    'iis3dhhc_pitch_angle',
    'iis3dhhc_yaw_angle',
    'iis3dhhc_tilt_angle',
    'iis3dhhc_azimuth_angle',
];
// Copy only the keys of obj that are defined. An absent key is left out of the record, so the
// 3-minute window merge (pkgHandler.ts mergePackages) keeps the value an earlier record gave it.
const definedKeys = (obj, keys) => {
    const out = {};
    for (const key of keys) {
        if (obj[key] !== undefined) {
            out[key] = obj[key];
        }
    }
    return out;
};
const PackageToSend = (pkg, timeStamp, bufferNumber, exp_name) => {
    const readyPoint = new influxdb_client_1.Point(pkg.ipv6)
        .tag('Exp_Name', exp_name)
        .floatField('buffer_number', bufferNumber)
        .timestamp(timeStamp);
    if (pkg.battery !== undefined) {
        readyPoint.floatField('battery', pkg.battery);
    }
    if (pkg.rssi !== undefined) {
        readyPoint.intField('rssi', pkg.rssi);
    }
    // Handle standard package fields
    if (pkg.light !== undefined) {
        readyPoint.floatField('light', pkg.light);
    }
    // Handle multiple sensor package fields
    if (pkg.bmp_390_u18_pressure !== undefined) {
        readyPoint
            .floatField('bmp_390_u18_pressure', pkg.bmp_390_u18_pressure || 0)
            .floatField('bmp_390_u18_temperature', pkg.bmp_390_u18_temperature || 0)
            .floatField('bmp_390_u19_pressure', pkg.bmp_390_u19_pressure || 0)
            .floatField('bmp_390_u19_temperature', pkg.bmp_390_u19_temperature || 0);
    }
    // Handle CO2 and Air Velocity fields
    if (pkg.co2_ppm !== undefined && pkg.air_velocity !== undefined) {
        readyPoint
            .floatField('co2_ppm', pkg.co2_ppm)
            .floatField('air_velocity', pkg.air_velocity);
    }
    // Handle the SP-v2 supply voltage (BER case 16 and the packed tail), in mV
    if (pkg.vbat_mv !== undefined) {
        readyPoint.floatField('vbat_mv', pkg.vbat_mv);
    }
    // Handle ZTP-315 Thermopile IR sensor fields
    if (pkg.ztp_315_object_temperature !== undefined) {
        readyPoint
            .floatField('ztp_315_surface_temperature', pkg.ztp_315_surface_temperature || 0)
            .floatField('ztp_315_ambient_temperature', pkg.ztp_315_ambient_temperature || 0)
            .floatField('ztp_315_object_temperature', pkg.ztp_315_object_temperature || 0)
            .floatField('ztp_315_voltage_output', pkg.ztp_315_voltage_output || 0)
            .floatField('ztp_315_temperature_offset', pkg.ztp_315_temperature_offset || 0)
            .floatField('ztp_315_emissivity', pkg.ztp_315_emissivity || 0)
            .floatField('ztp_315_calibrated_temperature', pkg.ztp_315_calibrated_temperature || 0);
    }
    // Handle IIS3DHHC accelerometer and inclinometer fields: write only the fields the record carries
    // (no SP sends temperature or the angles, so they are no longer written as 0)
    for (const key of IIS3DHHC_KEYS) {
        if (pkg[key] !== undefined) {
            readyPoint.floatField(key, pkg[key]);
        }
    }
    return { Ready: readyPoint };
};
exports.PackageToSend = PackageToSend;
const Package = (obj) => {
    let packageData;
    // Handle the standard package with light sensor
    if (obj.light !== undefined) {
        // console.log("Processing standard texas package");
        packageData = {
            ipv6: obj.ipv6,
            packet_number: obj.packet_number,
            light: obj.light,
            battery_t: obj.battery_t,
            battery: obj.battery,
            bmp_press: obj.bmp_press,
            bmp_temp: obj.bmp_temp,
            hdc_temp: obj.hdc_temp,
            hdc_humidity: obj.hdc_humidity,
            tmp107_amb: obj.tmp107_amb,
            tmp107_obj: obj.tmp107_obj,
            rssi: obj.rssi,
        };
    }
    // Handle the package with multiple sensors (BMP390, HDC, OPT)
    else if (obj.bmp_390_u18_pressure !== undefined) {
        // console.log("Processing multiple sensor advanced package");
        packageData = {
            ipv6: obj.ipv6,
            packet_number: obj.packet_number,
            battery: obj.batmon_battery_voltage,
            rssi: obj.rssi,
            bmp_390_u18_pressure: obj.bmp_390_u18_pressure,
            bmp_390_u18_temperature: obj.bmp_390_u18_temperature,
            bmp_390_u19_pressure: obj.bmp_390_u19_pressure,
            bmp_390_u19_temperature: obj.bmp_390_u19_temperature,
            hdc_2010_u13_temperature: obj.hdc_2010_u13_temperature,
            hdc_2010_u13_humidity: obj.hdc_2010_u13_humidity,
            hdc_2010_u16_temperature: obj.hdc_2010_u16_temperature,
            hdc_2010_u16_humidity: obj.hdc_2010_u16_humidity,
            hdc_2010_u17_temperature: obj.hdc_2010_u17_temperature,
            hdc_2010_u17_humidity: obj.hdc_2010_u17_humidity,
            opt_3001_u1_light_intensity: obj.opt_3001_u1_light_intensity,
            opt_3001_u2_light_intensity: obj.opt_3001_u2_light_intensity,
            opt_3001_u3_light_intensity: obj.opt_3001_u3_light_intensity,
            opt_3001_u4_light_intensity: obj.opt_3001_u4_light_intensity,
            opt_3001_u5_light_intensity: obj.opt_3001_u5_light_intensity,
            batmon_temperature: obj.batmon_temperature,
            batmon_battery_voltage: obj.batmon_battery_voltage,
            ztp_315_surface_temperature: obj.ztp_315_surface_temperature,
            ztp_315_ambient_temperature: obj.ztp_315_ambient_temperature,
            ztp_315_object_temperature: obj.ztp_315_object_temperature,
            ztp_315_voltage_output: obj.ztp_315_voltage_output,
            ztp_315_temperature_offset: obj.ztp_315_temperature_offset,
            ztp_315_emissivity: obj.ztp_315_emissivity,
            ztp_315_calibrated_temperature: obj.ztp_315_calibrated_temperature,
            // The packed base record (BER cases 44, 50, 56) may carry the advanced tail and the accelerometer
            ...definedKeys(obj, [
                'co2_ppm',
                'air_velocity',
                'vbat_mv',
                'iis3dhhc_x_acceleration',
                'iis3dhhc_y_acceleration',
                'iis3dhhc_z_acceleration',
            ]),
        };
    }
    // Handle CO2 and Air Velocity package type
    else if (obj.co2_ppm !== undefined && obj.air_velocity !== undefined) {
        // console.log("Processing CO2 and Air Velocity package");
        packageData = {
            ipv6: obj.ipv6,
            packet_number: obj.packet_number,
            co2_ppm: obj.co2_ppm,
            air_velocity: obj.air_velocity,
            battery: obj.battery,
            rssi: obj.rssi,
            // BER case 16 (SP-v2 advanced payload with VBAT)
            ...definedKeys(obj, ['vbat_mv']),
        };
    }
    // Handle ZTP-315 Thermopile IR sensor package type
    // else if (obj.ztp_315_object_temperature !== undefined) {
    //   console.log("Processing ZTP-315 Thermopile IR sensor package");
    //   packageData = {
    //     ipv6: obj.ipv6,
    //     packet_number: obj.packet_number,
    //     battery: obj.battery,
    //     rssi: obj.rssi,
    //     ztp_315_surface_temperature: obj.ztp_315_surface_temperature,
    //     ztp_315_ambient_temperature: obj.ztp_315_ambient_temperature,
    //     ztp_315_object_temperature: obj.ztp_315_object_temperature,
    //     ztp_315_voltage_output: obj.ztp_315_voltage_output,
    //     ztp_315_temperature_offset: obj.ztp_315_temperature_offset,
    //     ztp_315_emissivity: obj.ztp_315_emissivity,
    //     ztp_315_calibrated_temperature: obj.ztp_315_calibrated_temperature,
    //   };
    // } 
    // Unknown package structure
    else {
        throw new Error("Unknown package structure");
    }
    return {
        DB: packageData,
        ADDR: String(obj.ipv6),
        NUM: parseFloat(obj.packet_number || obj.package_number || 0),
        TIME: new Date(),
    };
};
exports.Package = Package;
exports.writeOptions = {
    /* the maximum points/line to send in a single batch to InfluxDB server */
    batchSize: 1001,
    /* default tags to add to every point */
    defaultTags: { GW: 'RPI4' },
    /* maximum size of the retry buffer - it contains items that could not be sent for the first time */
    maxBufferLines: 2958500,
    /* the count of retries, the delays between retries follow an exponential backoff strategy if there is no Retry-After HTTP header */
    maxRetries: 20,
    /* maximum delay between retries in milliseconds */
    maxRetryDelay: 3600000,
    /* minimum delay between retries in milliseconds */
    minRetryDelay: 60000,
    /* a random value of up to retryJitter is added when scheduling next retry */
    retryJitter: 10000,
    // ... or you can customize what to do on write failures when using a writeFailed fn, see the API docs for details
    writeFailed: function (error, lines, failedAttempts) {
        console.error(error);
        // if (failedAttempts > 5) {
        //   try {
        //     let array = fs.readFileSync('data.txt').toString().split("\n");
        //     const reWriteApi = client.getWriteApi(org, bucket, 's', writeOptions)
        //     reWriteApi.writeRecords(array);
        //   } catch (e) {
        //     console.error(e)
        //     // console.log('\nFinished ERROR')
        //   }
        // }
    },
    writeSuccess: (lines) => {
        console.log(lines);
    },
};
