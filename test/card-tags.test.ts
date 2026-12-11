import { describe, expect, it } from 'vitest';

import { cardTags, publicSpecs } from '../src/routes/catalog.js';

const spec = (label: string, value: string) => ({ label, value });

describe('card tag chips', () => {
  it('picks short, useful values with wattage and colour first', () => {
    expect(
      cardTags([
        spec('Shape', 'Round'),
        spec('Light Color', 'Natural white'),
        spec('Wattage', '10W'),
        spec('Country of Origin', 'India'),
      ]),
    ).toEqual(['10W', 'Natural white']);
  });

  it('skips long values, values with brackets and unhelpful labels', () => {
    expect(
      cardTags([
        spec('Wattage', '3 × 6W G9 LED bulbs (included)'),
        spec('Color Temperature', '2700K (Warm White)'),
        spec('Warranty', '2 years'),
        spec('Dimensions', '141 x 112 mm'),
        spec('Body Color', 'Black'),
      ]),
    ).toEqual(['Black']);
  });

  it('skips price, pack and series specs that read as bare numbers (Anchor)', () => {
    const anchor = [
      spec('Product Types', 'Dimmers'),
      spec('Unit Sale Price', '1058'),
      spec('Standard Packing Quantity', '10'),
      spec('Series', 'Roma Classic'),
    ];
    expect(cardTags(anchor)).toEqual(['Dimmers']);
    expect(publicSpecs(anchor).map((s) => s.label)).toEqual(['Product Types', 'Standard Packing Quantity', 'Series']);
  });

  it('shows the real wattage once, not the old bulb it replaces, and the colour by name (Havells LED Plus)', () => {
    expect(
      cardTags([
        spec('Wattage', '9W'),
        spec('Colour Temperature', '3000 K'),
        spec('Light Color', 'Warm White'),
        spec('Light Source Equivalent to Traditional Bulb', '56.66666667'),
        spec('Max. Wattage Replacement Bulb', '56.66666667 W'),
        spec('Wattage Equivalent', '56.66666667'),
      ]),
    ).toEqual(['9W', 'Warm White']);
  });

  it('never shows two wattages, whatever the second one is called (Havells Rojo)', () => {
    expect(
      cardTags([
        spec('Wattage', '7W'),
        spec('Max. Wattage Replacement Bulb', '1.666666667 W'),
        spec('Light Color', 'Blue'),
      ]),
    ).toEqual(['7W', 'Blue']);
    expect(cardTags([spec('Wattage', '15W'), spec('Lamp Wattage', '105 W'), spec('Colour Temperature', 'Cool Day Light')])).toEqual([
      '15W',
      'Cool Day Light',
    ]);
  });

  it('takes the colour, not a lamp base filed as the colour (Philips AceBright)', () => {
    expect(
      cardTags([
        spec('Base Type', 'B22'),
        spec('Light Color', 'B22'),
        spec('Colour Temperature', 'Cool White (CW)'),
        spec('Wattage', '12W'),
        spec('Base', 'Cool White'),
      ]),
    ).toEqual(['12W', 'Cool White']);
  });

  it('capitalises all-lowercase values and treats different cases as the same value', () => {
    expect(cardTags([spec('Wattage', '26W'), spec('Light Color', 'cool daylight'), spec('Colour Temperature', 'Cool Daylight')])).toEqual([
      '26W',
      'Cool Daylight',
    ]);
  });

  it('never repeats a value and returns nothing when there is nothing short', () => {
    expect(cardTags([spec('Body Color', 'White'), spec('Light Color', 'White')])).toEqual(['White']);
    expect(cardTags([spec('Material', 'Clear acrylic, milky white ceramics')]).length).toBe(0);
  });
});
