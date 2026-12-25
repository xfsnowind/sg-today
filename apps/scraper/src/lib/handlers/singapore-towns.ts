/** Places in Singapore, as the alternatives of a regular expression. A name can be missing. */

/** The towns and estates that a community can be named after. */
export const TOWNS =
  `Admiralty|Aljunied|AMK|Anchorvale|Ang Mo Kio|Ayer Rajah|Bedok|Bendemeer|Bidadari
  |Bishan|Boon Lay|Braddell Heights|Brickland|Buangkok|Bukit Batok|Bukit Gombak|Bukit Panjang
  |Bukit Timah|Buona Vista|Cairnhill|Canberra|Cashew|CCK|Changi|Changkat|Cheng San|Choa Chu Kang
  |Chong Pang|Chua Chu Kang|Ci Yuan|Clementi|Compassvale|Eunos|Fengshan|Fernvale|Fuchun|Gek Poh
  |Geylang Serai|Geylang|Harbourfront|Henderson|Hillview|Hong Kah|Hougang|Hwi Yoh|Jalan Besar
  |Jalan Kayu|Joo Chiat|Jurong Spring|Jurong|Kaki Bukit|Kallang|Kampong Chai Chee|Kampong Glam
  |Kampong Ubi|Katong|Keat Hong|Kebun Baru|Kembangan|Kim Seng|Kolam Ayer|Kovan|Kreta Ayer|Leng Kee
  |Limbang|MacPherson|Marine Parade|Marsiling|Marymount|Mountbatten|Nanyang|Naval Base|Nee Soon
  |Novena|Pasir Ris|Paya Lebar|Pek Kio|Pioneer|Potong Pasir|Punggol|Queenstown|Radin Mas|Rivervale
  |Sembawang|Seletar|Sengkang|Senja|Serangoon|Siglap|Simei|Taman Jurong|Tampines Boulevard|Tampines
  |Tanglin|Tanjong Pagar|Teck Ghee|Telok Blangah|Tengah|Thomson|Tiong Bahru|Toa Payoh|Ulu Pandan
  |West Coast|Whampoa|Woodgrove|Woodlands|YCK|Yew Tee|Yio Chu Kang|Yishun|Yuhua|Zhenghua`.replace(
    /\s*\n\s*/g,
    "",
  );

/** The same, with places where people meet and nobody lives. */
export const PLACES = `Bugis|Boat Quay|Botanic Gardens|Chinatown|City Hall|Clarke Quay|Dhoby Ghaut|East Coast|Golden Mile|HarbourFront|Kranji|Little India|Marina Bay|Newton|Orchard|Queen Street|Raffles Place|Sentosa|Somerset|Tanah Merah|Tuas|${TOWNS}`;
