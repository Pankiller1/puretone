import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareArtistNames, getArtistSortInitial } from '@/utils/artistSort';
import { sortPlaylistSongs } from '@/services/playback/playlistSnapshotCache';
import type { Song } from '@/types/music';

const rootDir = path.resolve(__dirname, '..');
const readText = (rel: string) => fs.readFileSync(path.resolve(rootDir, rel), 'utf8');

function makeSong(artist: string, id: string, title = 'Song'): Song {
  return {
    id,
    hash: id,
    title,
    artist,
    album: '',
    duration: 200,
    coverUrl: '',
  };
}

describe('Mixed Chinese / Latin artist initial sorting', () => {
  it('maps Chinese artist names to pinyin initials and Latin names to folded first letters', () => {
    expect(getArtistSortInitial('Adele')).toBe('A');
    expect(getArtistSortInitial('A-Lin')).toBe('A');
    expect(getArtistSortInitial('(G)I-DLE')).toBe('G');
    expect(getArtistSortInitial('G.E.M.')).toBe('G');
    expect(getArtistSortInitial('Édith Piaf')).toBe('E');
    expect(getArtistSortInitial('Taylor Swift')).toBe('T');
    expect(getArtistSortInitial('曹格')).toBe('C');
    expect(getArtistSortInitial('蔡依林')).toBe('C');
    expect(getArtistSortInitial('陳奕迅')).toBe('C');
    expect(getArtistSortInitial('邓紫棋')).toBe('D');
    expect(getArtistSortInitial('林俊杰')).toBe('L');
    expect(getArtistSortInitial('五月天')).toBe('W');
    expect(getArtistSortInitial('王菲')).toBe('W');
    expect(getArtistSortInitial('薛之谦')).toBe('X');
    expect(getArtistSortInitial('周杰伦')).toBe('Z');
    expect(getArtistSortInitial('3 Doors Down')).toBe('#');
    expect(getArtistSortInitial('')).toBe('#');
  });

  it('places Adele before 曹格 and sorts mixed artists by A–Z initial', () => {
    expect(compareArtistNames('Adele', '曹格')).toBeLessThan(0);
    expect(compareArtistNames('曹格', 'Adele')).toBeGreaterThan(0);
    expect(compareArtistNames('曹格', '周杰伦')).toBeLessThan(0);
    expect(compareArtistNames('曹格', '林俊杰')).toBeLessThan(0);

    // Same Chinese initial -> full pinyin order (Cai < Cao < Chen).
    expect(compareArtistNames('蔡依林', '曹格')).toBeLessThan(0);
    expect(compareArtistNames('曹格', '陈奕迅')).toBeLessThan(0);
    // Same initial Latin vs Han: Latin group first, still grouped under the same letter.
    expect(compareArtistNames('Adele', '阿杜')).toBeLessThan(0);

    const artists = [
      '曹格',
      'Adele',
      '周杰伦',
      'Taylor Swift',
      '林俊杰',
      'Beyoncé',
      '陳奕迅',
      '邓紫棋',
      'G.E.M.',
      '五月天',
      '王菲',
      'Rihanna',
      '李荣浩',
      'Maroon 5',
      'A-Lin',
      '蔡依林',
      '薛之谦',
      '3 Doors Down',
    ];
    const sorted = [...artists].sort(compareArtistNames);
    const initials = sorted.map(getArtistSortInitial).map((ch) => (ch === '#' ? '[' : ch));
    const expectedInitials = [...initials].sort();
    expect(initials).toEqual(expectedInitials);

    expect(sorted.indexOf('Adele')).toBeLessThan(sorted.indexOf('曹格'));
    expect(sorted.indexOf('Beyoncé')).toBeLessThan(sorted.indexOf('曹格'));
    expect(sorted.indexOf('曹格')).toBeLessThan(sorted.indexOf('G.E.M.'));
    expect(sorted.indexOf('林俊杰')).toBeLessThan(sorted.indexOf('Taylor Swift'));
    expect(sorted.indexOf('Taylor Swift')).toBeLessThan(sorted.indexOf('周杰伦'));
    expect(sorted[sorted.length - 1]).toBe('3 Doors Down');
  });

  it('sortPlaylistSongs artist mode uses the mixed initial comparator instead of zh-Hans-CN script grouping', () => {
    const songs = [
      makeSong('周杰伦', '1'),
      makeSong('曹格', '2'),
      makeSong('Adele', '3'),
      makeSong('G.E.M.', '4'),
      makeSong('陳奕迅', '5'),
      makeSong('Taylor Swift', '6'),
      makeSong('林俊杰', '7'),
    ];
    const sorted = sortPlaylistSongs(songs, 'artist');
    expect(sorted.map((s) => s.artist)).toEqual([
      'Adele',
      '曹格',
      '陳奕迅',
      'G.E.M.',
      '林俊杰',
      'Taylor Swift',
      '周杰伦',
    ]);
    // Does not mutate the source array
    expect(songs.map((s) => s.id)).toEqual(['1', '2', '3', '4', '5', '6', '7']);

    const src = readText('src/services/playback/playlistSnapshotCache.ts');
    expect(src).toContain("import { compareArtistNames } from '@/utils/artistSort'");
    expect(src).toContain('compareArtistNames(a.artist, b.artist)');
  });

  it('wires the shared helper into desktop song-table and cloud-drive artist sorting', () => {
    const table = readText('src/desktop/DesktopSongTable.vue');
    expect(table).toContain("import { compareArtistNames } from '@/utils/artistSort'");
    expect(table).toContain('compareArtistNames(av, bv) * mul');

    const cloud = readText('src/desktop/views/DesktopCloudView.vue');
    expect(cloud).toContain("import { compareArtistNames } from '@/utils/artistSort'");
    expect(cloud).toContain('compareArtistNames(a.artist, b.artist)');
  });
});
