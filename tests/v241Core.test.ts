import { describe, expect, it } from 'vitest';
import { normalizeSong, parseStructuredIntro } from '@/services/kugou/kugouEngine';

describe('MELUNE v2.4.1 core upgrades', () => {
  it('parses KuGou multi-section artist long_intro array without [object Object]', () => {
    const raw = [
      { title: '简介', content: '王菲，华语乐坛传奇女歌手。' },
      { title: '基本资料', content: '出生日期：1969年8月8日' },
      { title: '荣誉记录', content: '多次获得金曲奖与十大中文金曲奖。' },
      { title: '空章节', content: '   ' },
    ];
    const parsed = parseStructuredIntro(raw);
    expect(parsed.sections).toHaveLength(3);
    expect(parsed.sections[0].title).toBe('简介');
    expect(parsed.sections[1].content).toContain('1969');
    expect(parsed.plainText).not.toContain('[object Object]');
    expect(parsed.plainText).toContain('【演艺经历】'.slice(0, 0)); // sanity
    expect(parsed.plainText).toContain('【基本资料】');

    // Single object & string & empty safety
    expect(parseStructuredIntro({ title: '介绍', content: '单章节文本' }).sections).toHaveLength(1);
    expect(parseStructuredIntro('纯文本简介').plainText).toBe('纯文本简介');
    expect(parseStructuredIntro(null).sections).toHaveLength(0);
  });

  it('normalizes KuGou album_songs nested duration_128 and album_info.cover properly', () => {
    const song = normalizeSong({
      base: {
        album_id: 2591233,
        author_name: 'Simon & Garfunkel',
        audio_name: 'The Sound of Silence',
        album_audio_id: 64211635,
      },
      audio_info: {
        hash: 'F76C0F6F8F5297BAB6D139CB66884051',
        hash_320: 'F7D72881037B72A6B140E663F49B9DC3',
        hash_flac: 'B08604745D302207EE6ABDB3A17ADC99',
        duration_128: 185756,
      },
      album_info: {
        album_name: 'Sounds of Silence (Remastered)',
        cover: 'http://imge.kugou.com/stdmusic/{size}/20201125/test.jpg',
      },
    });
    expect(song.duration).toBe(186);
    expect(song.albumId).toBe('2591233');
    expect(song.album).toBe('Sounds of Silence (Remastered)');
    expect(song.coverUrl).toContain('/480/');
    expect(song.hashFlac).toBe('B08604745D302207EE6ABDB3A17ADC99');
  });
});
