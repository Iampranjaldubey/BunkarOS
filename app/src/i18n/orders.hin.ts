const d = {
  'order.title': 'Order', 'order.new': 'Naya order', 'order.edit': 'Order badlein', 'order.buyer': 'Buyer', 'order.orderNo': 'Order number', 'order.design': 'Design',
  'order.size': 'Size', 'order.qty': 'Kitne carpet', 'order.dueDate': 'Kab tak dena hai', 'order.price': 'Bhaav (₹ per carpet)', 'order.notes': 'Note', 'order.receivedOn': 'Order mila',
  'order.status': 'Status', 'order.status.new': 'Naya', 'order.status.in_production': 'Ban raha hai', 'order.status.finished': 'Taiyaar', 'order.status.delivered': 'Deliver',
  'order.overdue': 'Samay nikal gaya', 'order.dueSoon': '{n} din baaki', 'order.dueIn': '{n} din mein', 'order.lateBy': '{n} din late', 'order.delivered': 'Deliver hue', 'order.pending': 'Baaki',
  'order.amountPending': 'Baaki rakam', 'order.start': 'Kaam shuru', 'order.finish': 'Taiyaar ho gaya', 'order.deliver': 'Deliver karein', 'order.deliverQty': 'Kitne diye', 'order.fromStock': 'Taiyaar stock se ghataayein',
  'order.addNote': 'Note jodein', 'order.timeline': 'Kya-kya hua', 'order.empty': 'Abhi koi order nahi', 'order.emptyHint': 'Buyer ka pehla order jodein — design, size, kitne aur kab tak.',
  'order.filter.all': 'Sabhi', 'order.filter.open': 'Chaalu', 'order.counts': '{open} chaalu · {overdue} late', 'order.share': 'Status WhatsApp par bhejein',
  'order.shareText': '*{unit}*\nOrder {orderNo} — {design} {size}\nKul {qty} · Deliver {delivered} · Baaki {pending}\nStatus: {status}\nDelivery: {due}',
  'order.tooMany': 'Baaki se zyada nahi de sakte ({pending})', 'order.noBuyer': 'Pehle buyer jodein', 'order.newBuyer': 'Naya buyer',
  'buyer.title': 'Buyer', 'buyer.name': 'Naam / firm', 'buyer.phone': 'Phone', 'buyer.city': 'Shehar', 'buyer.empty': 'Abhi koi buyer nahi', 'buyer.orders': '{n} order',
  // Sprint 4A (L-001, #35, #44, #48): proofread (#9)
  'order.belowDelivered': '{n} deliver ho chuke hain, order isse kam nahi ho sakta',
  'log.undo.below_delivered': '{n} deliver ho chuke hain. Ise wapas lene par order isse kam reh jayega. Pehle delivery wapas lein.',
  'log.undo.order_has_deliveries': 'Is order par {n} deliver ho chuke hain. Pehle delivery wapas lein, phir order.',
  'reject.below_delivered': 'Order jitne deliver ho chuke usse kam ho jata, entry save nahi hui',
  'reject.order_has_deliveries': 'Is order par delivery darj hai, pehle delivery wapas lein; entry save nahi hui',
  'reject.unknown_order': 'Yeh order maujood nahi hai, entry save nahi hui',
  'reject.unknown_target': 'Jis entry ko wapas lena tha woh save nahi hui thi, isliye yeh bhi save nahi hui',
} as const;
export default d;
