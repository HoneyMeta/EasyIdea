import { beforeEach, describe, expect, it } from 'vitest'

import { isByPass, updateByPassRules } from '../ProxyManager'

/** Applies `rules`, then checks every [url, expected] pair. */
function expectBypass(rules: string[], cases: Array<[string, boolean]>) {
  updateByPassRules(rules)
  for (const [url, expected] of cases) {
    expect(isByPass(url), `${url} with ${JSON.stringify(rules)}`).toBe(expected)
  }
}

describe('proxy bypass rules', () => {
  beforeEach(() => updateByPassRules([]))

  it('never proxies loopback hosts, even without rules', () => {
    expectBypass(
      [],
      [
        ['http://localhost:4096/session', true],
        ['http://127.0.0.1:23333/v1/mcps', true],
        ['http://[::1]:8080', true],
        ['https://api.openai.com', false],
        ['not a url', false]
      ]
    )
  })

  it('matches exact hosts, *.domain and other wildcards', () => {
    expectBypass(
      ['lab.example.org'],
      [
        ['http://lab.example.org', true],
        ['http://www.lab.example.org', false]
      ]
    )
    expectBypass(
      ['*.example.org'],
      [
        ['http://api.example.org', true],
        ['http://example.org', true],
        ['http://example.net', false]
      ]
    )
    expectBypass(
      ['*mirror.cn'],
      [
        ['http://pypimirror.cn', true],
        ['http://mirror.cn', true],
        ['http://mirror.cnn', false]
      ]
    )
  })

  it('treats a leading dot as "domain and sub-domains"', () => {
    expectBypass(
      ['.example.org'],
      [
        ['https://example.org', true],
        ['https://a.b.example.org', true],
        ['https://example.com', false]
      ]
    )
    expectBypass(
      ['.cn'],
      [
        ['https://edu.cn', true],
        ['https://edu.com', false]
      ]
    )
    expectBypass(
      ['http://.scholar.org'],
      [
        ['http://www.scholar.org', true],
        ['https://www.scholar.org', false]
      ]
    )
  })

  it('honours scheme and port qualifiers, using 80/443 when the URL has no port', () => {
    expectBypass(
      ['https://secure.example.org'],
      [
        ['https://secure.example.org', true],
        ['https://secure.example.org:443/x', true],
        ['http://secure.example.org', false]
      ]
    )
    expectBypass(
      ['https://secure.example.org:8443'],
      [
        ['https://secure.example.org:8443', true],
        ['https://secure.example.org', false],
        ['https://secure.example.org:443', false]
      ]
    )
    expectBypass(
      ['https://a.*.example.org:99'],
      [
        ['https://a.api.example.org:99', true],
        ['https://a.api.example.org', false],
        ['http://a.api.example.org:99', false]
      ]
    )
  })

  it('matches IP literals, IPv4 wildcards and CIDR ranges of either family', () => {
    expectBypass(
      ['10.1.2.3', '[fd00::5]', '172.16.0.0/12', 'fefe:13::abc/33', '192.168.*.*'],
      [
        ['http://10.1.2.3', true],
        ['http://[fd00::5]', true],
        ['http://172.20.1.1', true],
        ['http://172.32.0.1', false],
        ['http://192.168.77.1', true],
        ['http://192.169.0.1', false],
        ['http://[fefe:13::abc]', true],
        ['http://10.1.2.4', false]
      ]
    )
    expectBypass(
      ['2001:db8::/32'],
      [
        ['http://[2001:db8:0:0:0:0:0:ffff]', true],
        ['http://[2001:db9::1]', false],
        ['http://32.1.13.184', false]
      ]
    )
  })

  it('keeps domain and IP rules apart', () => {
    expectBypass(
      ['*.*.*.*'],
      [
        ['http://1.2.3.4', true],
        ['http://a.b.c.d', false]
      ]
    )
  })

  it('accepts <local> and skips rules it cannot use', () => {
    expectBypass(
      ['<local>', '   ', '*.', 'intranet'],
      [
        ['http://localhost', true],
        ['http://intranet', true],
        ['http://dev.localdomain', false],
        ['http://trailing.', false]
      ]
    )
  })
})
