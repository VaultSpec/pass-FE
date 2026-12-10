import { describe, expect, it } from 'vitest'
import {
  bankMentioned, bankNamed, cardNetwork, detectNetwork, indianBank, isVaultSpecHost, isVaultSpecItem, legacyCardTypeField, networkNamed,
  promotingLegacyCardType,
} from './cards'
import { subtitle } from './items'
import type { Payload } from './items'

// Same cases as CardInfoTests.swift and CardInfoTest.kt.
describe('card networks', () => {
  it.each([
    ['4111 1111 1111 1111', 'visa'], ['4012888888881881', 'visa'],
    ['5555555555554444', 'mastercard'], ['5105105105105100', 'mastercard'], ['2223003122003222', 'mastercard'], ['2720999999999999', 'mastercard'],
    ['6070-8100-0000-0006', 'rupay'], ['6521 5300 0000 0006', 'rupay'], ['8171 0000 0000 0004', 'rupay'], ['5085 0000 0000 0000', 'rupay'],
    ['378282246310005', 'amex'], ['371449635398431', 'amex'],
    ['6011111111111117', 'discover'], ['6445644564456445', 'discover'], ['6500000000000002', 'discover'], ['6221260000000000', 'discover'],
    ['30569309025904', 'diners'], ['38520000023237', 'diners'], ['36227206271667', 'diners'],
    ['3530111333300000', 'jcb'], ['3566002020360505', 'jcb'],
  ])('%s is %s', (number, network) => expect(detectNetwork(number)).toBe(network))

  it('has no network for unknown or too-short numbers', () => {
    expect(detectNetwork('')).toBeNull()
    expect(detectNetwork('abcd')).toBeNull()
    expect(detectNetwork('9999 0000 0000 0000')).toBeNull()
    expect(detectNetwork('1234')).toBeNull()
    expect(detectNetwork('4')).toBe('visa')
    expect(detectNetwork('5')).toBeNull()
  })

  it('matches stored card types', () => {
    expect(networkNamed('Visa')).toBe('visa')
    expect(networkNamed('  VISA  ')).toBe('visa')
    expect(networkNamed('MasterCard')).toBe('mastercard')
    expect(networkNamed('Rupay')).toBe('rupay')
    expect(networkNamed('American Express')).toBe('amex')
    expect(networkNamed('amex')).toBe('amex')
    expect(networkNamed('Diners Club')).toBe('diners')
    expect(networkNamed('Discover')).toBe('discover')
    expect(networkNamed('JCB')).toBe('jcb')
    expect(networkNamed('Debit')).toBeNull()
    expect(networkNamed('')).toBeNull()
  })

  it('lets a stored card type override the number', () => {
    const card: Payload = { type: 'card', title: 'Co-branded', number: '6070810000000006', card_type: 'Visa' }
    expect(cardNetwork(card)).toBe('visa')
    expect(subtitle(card)).toBe('Visa •••• 0006')
    expect(cardNetwork({ type: 'card', title: 'Detected', number: '6070810000000006' })).toBe('rupay')
    expect(cardNetwork({ type: 'card', title: 'Other', number: '4111111111111111', card_type: 'Maestro' })).toBe('visa')
  })

  it('shows an imported "type: Visa" field as the card type', () => {
    const card: Payload = { type: 'card', title: 'Debit Card', number: '5555555555554444', fields: [
      { id: 't', label: 'type', kind: 'text', value: 'Visa' }, { id: 'z', label: 'ZIP', kind: 'text', value: '560001' },
    ] }
    expect(legacyCardTypeField(card)?.id).toBe('t')
    expect(cardNetwork(card)).toBe('visa')
    const shown = promotingLegacyCardType(card)
    expect(shown.card_type).toBe('Visa')
    expect(shown.fields?.map((f) => f.id)).toEqual(['z'])
    expect(card.fields).toHaveLength(2)
  })

  it('keeps a type field that is not a network', () => {
    const card: Payload = { type: 'card', title: 'Card', fields: [{ id: 't', label: 'Type', kind: 'text', value: 'Debit' }] }
    expect(legacyCardTypeField(card)).toBeNull()
    expect(promotingLegacyCardType(card)).toBe(card)
    const brand: Payload = { type: 'card', title: 'Card', fields: [{ id: 'b', label: 'Brand', kind: 'text', value: 'Maestro' }] }
    const promoted = promotingLegacyCardType(brand)
    expect(promoted.card_type).toBe('Maestro')
    expect(promoted.fields).toBeUndefined()
    const login: Payload = { type: 'login', title: 'Site', fields: [{ id: 't', label: 'type', kind: 'text', value: 'Visa' }] }
    expect(legacyCardTypeField(login)).toBeNull()
  })
})

describe('Indian banks', () => {
  it('matches bank names and aliases', () => {
    expect(bankNamed('State Bank of India')).toBe('sbi')
    expect(bankNamed('SBI')).toBe('sbi')
    expect(bankNamed('hdfc bank')).toBe('hdfc')
    expect(bankNamed('ICICI')).toBe('icici')
    expect(bankNamed('Kotak Mahindra Bank')).toBe('kotak')
    expect(bankNamed('IDFC FIRST Bank')).toBe('idfcFirst')
    expect(bankNamed('Bank of Baroda')).toBe('bankOfBaroda')
    expect(bankNamed('Yes Bank')).toBe('yes')
    expect(bankNamed('Chase')).toBeNull()
  })

  it('finds a bank named in a title', () => {
    expect(bankMentioned('HDFC Millennia')).toBe('hdfc')
    expect(bankMentioned('SBI SimplyCLICK')).toBe('sbi')
    expect(bankMentioned('Axis Ace')).toBe('axis')
    expect(bankMentioned('Yes Bank')).toBe('yes')
    expect(bankMentioned('Yes, the travel card')).toBeNull()
    expect(bankMentioned('Union Square rewards')).toBeNull()
    expect(bankMentioned('Debit Card')).toBeNull()
  })

  it('prefers bank_name over the title', () => {
    expect(indianBank({ type: 'card', title: 'HDFC Millennia', bank_name: 'Axis Bank' })).toBe('axis')
    expect(indianBank({ type: 'bank_account', title: 'Salary account', bank_name: 'Union Bank of India' })).toBe('union')
    expect(indianBank({ type: 'login', title: 'HDFC NetBanking' })).toBeNull()
  })
})

describe('VaultSpec websites', () => {
  it.each([
    'vaultspec.me', 'https://vaultspec.me', 'https://pass.vaultspec.me/login', 'vaultspec.in', 'www.vaultspec.in',
    'https://accounts.vaultspec.me/', 'VAULTSPEC.ME', 'vaultspec.com', 'app.vaultspec.co.in', 'vaultspec.dev:8443',
  ])('%s is VaultSpec', (url) => expect(isVaultSpecHost(url)).toBe(true))

  it.each([
    '', 'vaultspec', 'notvaultspec.me', 'vaultspec-phish.me', 'vaultspec.me.evil.com', 'vaultspec.evil.com',
    'https://evil.com/vaultspec.me', 'https://evil.com?u=vaultspec.me', 'vaultspec.m3', 'vault-spec.me', 'github.com',
  ])('%s is not', (url) => expect(isVaultSpecHost(url)).toBe(false))

  it('checks every website of an item', () => {
    expect(isVaultSpecItem({ type: 'login', title: 'VaultSpec', urls: ['https://github.com', 'https://pass.vaultspec.me'] })).toBe(true)
    expect(isVaultSpecItem({ type: 'login', title: 'VaultSpec', urls: ['https://github.com'] })).toBe(false)
  })
})
