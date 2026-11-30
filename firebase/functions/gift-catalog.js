// The gifts people can send, and their prices. This file is the single source of truth: the app asks the
// server for this list, and the server charges exactly these amounts, so a tampered app can't change a price.
// Amounts are in whole rupees. Match these to vouchers you can actually buy from your voucher provider.
module.exports = {
  currency: 'INR',
  symbol: '₹',
  maxPerDay: 3,                 // most gifts one account can send in 24 hours (a brake on scams and stolen cards)
  items: [
    { id: 'coffee',  emoji: '☕', title: 'Coffee on me',   amount: 250,  blurb: 'A café voucher for their next cup.' },
    { id: 'dessert', emoji: '🍰', title: 'Dessert run',    amount: 400,  blurb: 'Something sweet, delivered.' },
    { id: 'movie',   emoji: '🎬', title: 'Movie night',    amount: 500,  blurb: 'A ticket voucher for a film of their choice.' },
    { id: 'dinner',  emoji: '🍜', title: 'Dinner in',      amount: 750,  blurb: 'A food-delivery voucher for a proper meal.' },
    { id: 'flowers', emoji: '💐', title: 'Flowers',        amount: 900,  blurb: 'A florist voucher.' },
    { id: 'treat',   emoji: '🎁', title: 'Pick your own',  amount: 1500, blurb: 'A shopping voucher they can spend anywhere.' }
  ]
};
