/* Sri Yantra lore used by the game. Every statement here is taken from the sources listed in SY.SOURCES.
   Avarana names, Chakreshvaris and yogini classes: shivashakti.com/shripuja and en.wikipedia.org/wiki/Sri_Yantra.
   Drawing practice: Saundaryalahari commentaries of Kaivalyashrama and Lakshmidhara (as reported in Kavi Mahesh's 2023
   IJSR paper and the "Brief notes on Sri Chakra" pdf); Sri Vidya Ratna Sutras' centre-outward list (Kavi Mahesh 2023).
   Yoginis of the outer ten: Kulottirna (Sreevidya Tantram commentary on Saundaryalahari 11), Kulakula (shivashakti.com). */
(function (SY) {
  'use strict';

  // The nine enclosures, numbered from the outside inward, the order of worship.
  SY.AVARANAS = [
    { key: 'bhupura', name: 'Trailokya Mohana Chakra', meaning: 'Enchanter of the three worlds',
      shape: 'The bhupura: the earth square of three lines with four gates', ruler: 'Tripura',
      yogini: 'Prakata yoginis (the manifest ones)' },
    { key: 'p16', name: 'Sarvasha Paripuraka Chakra', meaning: 'Fulfiller of all hopes',
      shape: 'The lotus of sixteen petals', ruler: 'Tripureshi', yogini: 'Gupta yoginis (the hidden ones)' },
    { key: 'p8', name: 'Sarva Sankshobhana Chakra', meaning: 'Stirrer of all',
      shape: 'The lotus of eight petals', ruler: 'Tripurasundari', yogini: 'Guptatara yoginis (the more hidden ones)' },
    { key: 'r14', name: 'Sarva Saubhagyadayaka Chakra', meaning: 'Giver of all good fortune',
      shape: 'The fourteen triangles (chaturdashara)', ruler: 'Tripuravasini', yogini: 'Sampradaya yoginis (of the tradition)' },
    { key: 'r10o', name: 'Sarvartha Sadhaka Chakra', meaning: 'Accomplisher of all aims',
      shape: 'The outer ten triangles (bahirdashara)', ruler: 'Tripurashri', yogini: 'Kulottirna yoginis (called Kulakula in some puja texts)' },
    { key: 'r10i', name: 'Sarva Rakshakara Chakra', meaning: 'Protector of all',
      shape: 'The inner ten triangles (antardashara)', ruler: 'Tripuramalini', yogini: 'Nigarbha yoginis' },
    { key: 'r8', name: 'Sarva Rogahara Chakra', meaning: 'Remover of all ills',
      shape: 'The eight triangles (ashtakona)', ruler: 'Tripurasiddha', yogini: 'Rahasya yoginis (the secret ones)' },
    { key: 'r1', name: 'Sarva Siddhiprada Chakra', meaning: 'Giver of all attainments',
      shape: 'The central triangle (trikona), pointing down', ruler: 'Tripuramba', yogini: 'Atirahasya yoginis (the most secret ones)' },
    { key: 'bindu', name: 'Sarvanandamaya Chakra', meaning: 'Full of all bliss',
      shape: 'The bindu, the central point', ruler: 'Lalita Maha Tripurasundari, the Devi herself',
      yogini: 'Here the Devi herself is worshipped' }
  ];

  // The five rings of the 43 triangles, listed from the centre outward (1, 8, 10, 10, 14).
  SY.RINGS = [
    { key: 'r1', count: 1, name: 'Trikona', note: 'the central triangle' },
    { key: 'r8', count: 8, name: 'Ashtakona', note: 'eight triangles' },
    { key: 'r10i', count: 10, name: 'Antardashara', note: 'inner ten triangles' },
    { key: 'r10o', count: 10, name: 'Bahirdashara', note: 'outer ten triangles' },
    { key: 'r14', count: 14, name: 'Chaturdashara', note: 'fourteen triangles' }
  ];

  SY.LEARN = [
    ['What the Sri Yantra is', 'The Sri Yantra (Sri Chakra) is the yantra of the Shri Vidya tradition, the geometric form of the Devi Lalita Tripurasundari. Nine triangles interlock around a central point: four point up and are called Shiva triangles, five point down and are called Shakti triangles. Together they form 43 small triangles, inside a lotus of eight petals, a lotus of sixteen petals, three circles and the bhupura, the earth square with four gates.'],
    ['How it is drawn', 'The centre, the vertical diameter and a circle are laid down first, only as reference. The diameter is divided into 48 parts and nine horizontal lines are drawn at parts 6, 12, 17, 20, 23, 27, 30, 36 and 42. The two ends of each line are joined to the centre of another line, and that makes the nine triangles. This method is given in the Saundaryalahari commentaries of Kaivalyashrama and Lakshmidhara. The Sri Vidya Ratna Sutras list the parts from the centre outward: the bindu, the triangles, the eight petals, the sixteen petals, the three circles and the earth square, which is the order the outer parts are drawn here. The bindu is the last point drawn, at the centre of the innermost triangle.'],
    ['Why this game uses refined lines', 'Drawn with whole-number marks, the lines do not meet exactly at every crossing. This game uses a refined version of the same nine lines so that every meeting point is exact. Each line still shows its traditional mark.'],
    ['The 43 triangles', 'Counted from the centre outward: the trikona (1), the ashtakona (8), the inner ten (10), the outer ten (10) and the fourteen (14). 1 + 8 + 10 + 10 + 14 = 43.'],
    ['Two directions', 'Srishti, manifestation, reads the chakra from the centre outward. Samhara, also called laya, gathers it back from the bhupura inward to the bindu; this inward path is the path of the sadhaka. In the navavarana puja the nine enclosures are counted from the bhupura and worshipped one by one inward, ending at the bindu.'],
    ['About this game', 'This is a learning game, not a ritual and not a substitute for initiation (diksha) or a teacher. Ritual procedures in Shri Vidya are taught by a guru. The music is original and made in code, in raga Bhupali (Mohanam).']
  ];

  SY.SOURCES = [
    ['Sri Yantra, Wikipedia', 'https://en.wikipedia.org/wiki/Sri_Yantra'],
    ['Shri Yantra puja, shivashakti.com', 'https://shivashakti.com/shripuja'],
    ['What Is Sri Chakra?, srividya.net', 'https://srividya.net/?p=12610'],
    ['Kavi Mahesh, Understanding the geometry of Sri Chakra, International Journal of Sanskrit Research, 2023', 'https://www.anantaajournal.com/archives/2023/vol9issue6/PartD/9-6-39-715.pdf'],
    ['Brief notes on Sri Chakra: construction and archana', 'https://srilalithatripurasundari.wordpress.com/wp-content/uploads/2012/06/brief-notes-on-sri-chakra-yantra-definition-construction-and-archana-procedure.pdf'],
    ['Geometry of Srichakra, Vagmi', 'https://www.vagmionline.com/html/downloads/Geometry_Of_SriChakra.pdf'],
    ['Saundaryalahari verses 11 to 20 with commentary, Sreevidya Tantram', 'https://sreevidyatantram.blogspot.com/2017/04/saundaryalahari-11-20.html'],
    ['Sri Yantra: mathematical construction (triangle data, CC BY-SA 4.0), texample.net', 'https://texample.net/sri-yantra/']
  ];
})(globalThis.SY = globalThis.SY || {});
