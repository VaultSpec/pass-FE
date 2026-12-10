# Icons and logos

Everything here is bundled with the apps; nothing is fetched over the network.

## Item, field and vault icons

[Phosphor Icons](https://phosphoricons.com) 2.1.1, duotone weight (MIT, licence below): the path data of the icons Pass
uses, copied from the `@phosphor-icons/core` npm package into `web/src/ui/phosphor.tsx`, tinted per type. The mapping from item types and vaults to icons is in `web/src/ui/itemIcons.tsx`; the
Apple and Android apps use the same icons and colours. Other interface icons are [Lucide](https://lucide.dev) (ISC).

## Card networks

| Network | Logo | Source |
|---|---|---|
| Visa | `visa` | Simple Icons (CC0), paths in `web/src/ui/brandPaths.ts` |
| Mastercard | `mastercard` | Simple Icons (CC0) |
| American Express | `americanexpress` | Simple Icons (CC0) |
| Discover | `discover` | Simple Icons (CC0) |
| Diners Club | `dinersclub` | Simple Icons (CC0) |
| JCB | `jcb` | Simple Icons (CC0) |
| RuPay | Wordmark set in text ("Ru" blue, "Pay" orange) | No clean openly licensed logo; drawn by the app |

## Indian banks

| Bank | Logo | Source |
|---|---|---|
| HDFC Bank | `hdfcbank` | Simple Icons (CC0) |
| ICICI Bank | `icicibank` | Simple Icons (CC0) |
| Axis Bank | `axisbank` | Simple Icons (CC0) |
| State Bank of India, Kotak Mahindra, Punjab National Bank, Bank of Baroda, Canara, Union Bank of India, IDFC First, Yes Bank, IndusInd, Federal Bank | Monogram (SBI, kotak, PNB, BoB, CB, UBI, IDFC, YES, IIB, FB) in white on the bank's brand colour | No openly licensed logo; drawn by the app |

Brand names, logos and colours remain trademarks of their owners and are used only to identify the user's own cards.

## VaultSpec items

Items whose website is `vaultspec.me`, `vaultspec.in` or any `*.vaultspec.<tld>` show the Pass app icon.

## Phosphor licence

```
MIT License

Copyright (c) 2023 Phosphor Icons

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
