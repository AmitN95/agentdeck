import { describe, expect, it } from 'vitest'
import { askedGroup, incomingGroup, pickable, type HelpAsked, type HelpIncoming, type HelpOffer } from './help'

const asked = (state: HelpAsked['state'], ...offers: HelpOffer['state'][]) => ({ state, offers: offers.map((s, i) => ({ member_id: `m${i}`, name: 'Dana', state: s })) }) as unknown as HelpAsked

describe('where a request for help belongs on the screen', () => {
  it('your own requests: what waits for you, what runs, what ended', () => {
    expect(askedGroup(asked('waiting'))).toBe('Needs you')
    expect(askedGroup(asked('open'))).toBe('In progress')
    expect(askedGroup(asked('open', 'offered', 'declined'))).toBe('Needs you')
    // Once somebody is chosen, the other offers ask nothing of you.
    expect(pickable(asked('open', 'offered', 'chosen'))).toBe(false)
    expect(askedGroup(asked('open', 'offered', 'chosen'))).toBe('In progress')
    expect(askedGroup(asked('open', 'declined', 'sent'))).toBe('Done')
    expect(askedGroup(asked('closed', 'offered'))).toBe('Done')
  })

  it('requests from teammates', () => {
    const at = (state: HelpIncoming['state']) => incomingGroup({ state } as HelpIncoming)
    expect([at('open'), at('chosen'), at('approved'), at('drafted')]).toEqual(Array(4).fill('Needs you'))
    expect(at('offered')).toBe('In progress')
    expect(at('sent')).toBe('Done')
  })
})
