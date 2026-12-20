import { describe, expect, it } from 'vitest';
import {
  countSelected,
  inPriceRange,
  parseCollectionSearch,
  parseTraits,
  serializeTraits,
  toggleTrait,
} from '../src/lib/filters';

describe('trait filters in the URL', () => {
  it('round-trips untrusted trait text, separators included', () => {
    const sel = { 'Eyes: left': ['Laser,red', '100%'], Fur: ['Mud'] };
    const raw = serializeTraits(sel);
    expect(raw).toBe('Eyes%3A%20left:100%25,Eyes%3A%20left:Laser%2Cred,Fur:Mud');
    expect(parseTraits(raw)).toEqual({ 'Eyes: left': ['100%', 'Laser,red'], Fur: ['Mud'] });
  });

  it('serializes sorted and deduplicated, empty → undefined', () => {
    expect(serializeTraits({ b: ['2', '1', '1'], a: ['x'] })).toBe('a:x,b:1,b:2');
    expect(serializeTraits({})).toBeUndefined();
  });

  it('drops garbage pairs and keeps the API limits', () => {
    expect(parseTraits('noColon,:x,y:,Fur:%E0%A4%A,Fur:Mud')).toEqual({ Fur: ['Mud'] });
    expect(parseTraits(123)).toEqual({});
    const many = Array.from({ length: 25 }, (_, i) => `t${i}:v`).join(',');
    expect(Object.keys(parseTraits(many))).toHaveLength(20);
    const values = Array.from({ length: 60 }, (_, i) => `t:v${i}`).join(',');
    expect(parseTraits(values).t).toHaveLength(50);
  });

  it('toggles values and drops an emptied type', () => {
    let s = toggleTrait({}, 'Fur', 'Mud');
    s = toggleTrait(s, 'Fur', 'Dust');
    expect(countSelected(s)).toBe(2);
    s = toggleTrait(toggleTrait(s, 'Fur', 'Mud'), 'Fur', 'Dust');
    expect(s).toEqual({});
  });

  it('validates the collection search, never throws', () => {
    expect(
      parseCollectionSearch({
        tab: 'offers',
        traits: 'Fur:Mud',
        listed: '1',
        sort: 'rarity',
        min: '1.5',
        max: 20,
        view: 'table',
        size: 'l',
      }),
    ).toEqual({
      tab: 'offers',
      traits: 'Fur:Mud',
      listed: 1,
      sort: 'rarity',
      min: '1.5',
      max: '20',
      view: 'table',
      size: 'l',
    });
    expect(
      parseCollectionSearch({
        tab: 'x',
        sort: 'cheap',
        min: '-1',
        max: '1e5',
        listed: 'yes',
        view: 'grid',
      }),
    ).toEqual({});
  });

  it('price range matches listed items only', () => {
    expect(inPriceRange(null, null, null)).toBe(true);
    expect(inPriceRange(null, 1n, null)).toBe(false);
    expect(inPriceRange(5n, 5n, 5n)).toBe(true);
    expect(inPriceRange(4n, 5n, null)).toBe(false);
    expect(inPriceRange(6n, null, 5n)).toBe(false);
  });
});
