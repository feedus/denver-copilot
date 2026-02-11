import { describe, it } from 'node:test';
import assert from 'node:assert';
import parseMetar from '../src/services/metarParser.js';

describe('METAR Parser', () => {
  const fixtures = [
    {
      name: 'standard observation',
      raw: 'METAR KDEN 051853Z 22016G25KT 10SM FEW045 SCT120 BKN200 16/M08 A3031',
      expected: {
        type: 'METAR',
        station: 'KDEN',
        tempC: 16,
        dewpointC: -8,
        windDirDeg: 220,
        windSpeedKt: 16,
        windGustKt: 25,
        windVariable: false,
        visibilitySm: 10,
        altimeterInhg: 30.31,
      },
    },
    {
      name: 'calm wind',
      raw: 'METAR KDEN 051753Z 00000KT 10SM CLR 12/M10 A3028',
      expected: {
        windSpeedKt: 0,
        windDirDeg: null,
        windGustKt: null,
        windVariable: false,
        clouds: [],
      },
    },
    {
      name: 'variable wind',
      raw: 'METAR KDEN 051653Z VRB03KT 10SM SCT250 14/M09 A3029',
      expected: {
        windVariable: true,
        windDirDeg: null,
        windSpeedKt: 3,
        windGustKt: null,
      },
    },
    {
      name: 'negative temps',
      raw: 'METAR KDEN 051553Z 36012KT 10SM OVC015 M05/M12 A3045',
      expected: {
        tempC: -5,
        dewpointC: -12,
        windDirDeg: 360,
        windSpeedKt: 12,
      },
    },
    {
      name: 'SPECI report',
      raw: 'SPECI KDEN 051823Z 31025G40KT 7SM -SN BKN015 OVC025 01/M03 A2998',
      expected: {
        type: 'SPECI',
        windGustKt: 40,
        tempC: 1,
        dewpointC: -3,
        visibilitySm: 7,
        windDirDeg: 310,
        windSpeedKt: 25,
      },
    },
    {
      name: 'variable wind with gust',
      raw: 'METAR KDEN 051923Z VRB05G15KT 10SM SCT100 20/05 A3025',
      expected: {
        windVariable: true,
        windSpeedKt: 5,
        windGustKt: 15,
        windDirDeg: null,
        tempC: 20,
        dewpointC: 5,
      },
    },
    {
      name: 'multiple cloud layers',
      raw: 'METAR KDEN 052053Z 18010KT 10SM FEW030 SCT060 BKN100 OVC200 22/10 A3020',
      expected: {
        clouds: [
          { cover: 'FEW', base_ft: 3000 },
          { cover: 'SCT', base_ft: 6000 },
          { cover: 'BKN', base_ft: 10000 },
          { cover: 'OVC', base_ft: 20000 },
        ],
      },
    },
    {
      name: 'vertical visibility',
      raw: 'METAR KDEN 052153Z 09005KT 1/2SM FG VV002 08/08 A3018',
      expected: {
        visibilitySm: 0.5,
        clouds: [{ cover: 'VV', base_ft: 200 }],
      },
    },
    {
      name: 'SKC (sky clear)',
      raw: 'METAR KDEN 052253Z 27008KT 10SM SKC 25/M05 A3015',
      expected: {
        clouds: [],
        tempC: 25,
        dewpointC: -5,
      },
    },
  ];

  for (const fixture of fixtures) {
    it(`should parse ${fixture.name}`, () => {
      const result = parseMetar(fixture.raw, new Date('2025-03-05T18:53:00Z'));

      for (const [key, expectedValue] of Object.entries(fixture.expected)) {
        if (Array.isArray(expectedValue)) {
          assert.deepStrictEqual(
            result[key],
            expectedValue,
            `${key} mismatch in "${fixture.name}"`
          );
        } else {
          assert.strictEqual(
            result[key],
            expectedValue,
            `${key} mismatch in "${fixture.name}": expected ${expectedValue}, got ${result[key]}`
          );
        }
      }
    });
  }

  it('should calculate Fahrenheit temperatures', () => {
    const result = parseMetar('METAR KDEN 051853Z 22016KT 10SM FEW045 16/M08 A3031');
    assert.strictEqual(result.tempF, 61); // 16°C = 60.8°F → 61
    assert.strictEqual(result.dewpointF, 18); // -8°C = 17.6°F → 18
  });

  it('should derive flight category VFR', () => {
    const result = parseMetar('METAR KDEN 051853Z 22016KT 10SM FEW045 16/M08 A3031');
    assert.strictEqual(result.flightCategory, 'VFR');
  });

  it('should derive flight category IFR', () => {
    const result = parseMetar('METAR KDEN 051853Z 22016KT 2SM OVC008 16/M08 A3031');
    assert.strictEqual(result.flightCategory, 'IFR');
  });

  it('should derive flight category LIFR', () => {
    const result = parseMetar('METAR KDEN 051853Z 22016KT 1/2SM OVC002 16/M08 A3031');
    assert.strictEqual(result.flightCategory, 'LIFR');
  });

  it('should handle raw METAR string storage', () => {
    const raw = 'METAR KDEN 051853Z 22016KT 10SM CLR 16/M08 A3031';
    const result = parseMetar(raw);
    assert.strictEqual(result.rawMetar, raw);
  });
});
