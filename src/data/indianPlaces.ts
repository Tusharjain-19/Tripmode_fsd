export type OfflinePlace = {
  name: string;
  detail: string;
  lngLat: [number, number];
  keywords?: string[];
};

/**
 * Curated open-source OpenStreetMap Indian places dataset (cities, colleges,
 * airports, railway stations, malls, bus hubs, and landmarks) for 0 ms keyless lookup.
 */
export const INDIAN_PLACES: OfflinePlace[] = [
  // Major Cities
  { name: "Jaipur", detail: "Rajasthan, India", lngLat: [75.7873, 26.9124] },
  { name: "Udaipur", detail: "City of Lakes, Rajasthan", lngLat: [73.7125, 24.5854] },
  {
    name: "Delhi",
    detail: "National Capital Region, India",
    lngLat: [77.209, 28.6139],
    keywords: ["new delhi"],
  },
  { name: "Agra", detail: "Taj Mahal City, Uttar Pradesh", lngLat: [78.0081, 27.1767] },
  { name: "Mumbai", detail: "Maharashtra, India", lngLat: [72.8777, 19.076] },
  { name: "Pune", detail: "Maharashtra, India", lngLat: [73.8567, 18.5204] },
  {
    name: "Bengaluru",
    detail: "Karnataka, India",
    lngLat: [77.5946, 12.9716],
    keywords: ["bangalore", "blr"],
  },
  { name: "Kochi", detail: "Kerala, India", lngLat: [76.2673, 9.9312], keywords: ["cochin"] },
  { name: "Mysuru", detail: "Karnataka, India", lngLat: [76.6394, 12.2958], keywords: ["mysore"] },
  { name: "Hyderabad", detail: "Telangana, India", lngLat: [78.4867, 17.385] },
  {
    name: "Chennai",
    detail: "Tamil Nadu, India",
    lngLat: [80.2707, 13.0827],
    keywords: ["madras"],
  },
  {
    name: "Kolkata",
    detail: "West Bengal, India",
    lngLat: [88.3639, 22.5726],
    keywords: ["calcutta"],
  },
  { name: "Chandigarh", detail: "Punjab & Haryana, India", lngLat: [76.7794, 30.7333] },
  { name: "Goa", detail: "Panaji, India", lngLat: [73.8278, 15.2993] },
  { name: "Manali", detail: "Himachal Pradesh, India", lngLat: [77.1892, 32.2432] },
  { name: "Ahmedabad", detail: "Gujarat, India", lngLat: [72.5714, 23.0225] },
  { name: "Surat", detail: "Gujarat, India", lngLat: [72.8311, 21.1702] },
  { name: "Vadodara", detail: "Gujarat, India", lngLat: [73.1812, 22.3072] },
  { name: "Indore", detail: "Madhya Pradesh, India", lngLat: [75.8577, 22.7196] },
  { name: "Bhopal", detail: "Madhya Pradesh, India", lngLat: [77.4126, 23.2599] },
  { name: "Lucknow", detail: "Uttar Pradesh, India", lngLat: [80.9462, 26.8467] },
  { name: "Varanasi", detail: "Uttar Pradesh, India", lngLat: [82.9739, 25.3176] },
  { name: "Coimbatore", detail: "Tamil Nadu, India", lngLat: [76.9558, 11.0168] },
  {
    name: "Thiruvananthapuram",
    detail: "Kerala, India",
    lngLat: [76.9366, 8.5241],
    keywords: ["trivandrum"],
  },
  {
    name: "Visakhapatnam",
    detail: "Andhra Pradesh, India",
    lngLat: [83.2185, 17.6868],
    keywords: ["vizag"],
  },
  { name: "Nagpur", detail: "Maharashtra, India", lngLat: [79.0882, 21.1458] },
  { name: "Shimla", detail: "Himachal Pradesh, India", lngLat: [77.1734, 31.1048] },
  { name: "Rishikesh", detail: "Uttarakhand, India", lngLat: [78.2676, 30.0869] },

  // Colleges & Universities
  {
    name: "BMS College of Engineering (BMSCE)",
    detail: "Bull Temple Rd, Basavanagudi, Bengaluru",
    lngLat: [77.5655, 12.941],
    keywords: ["bmsce", "bms", "college", "basavanagudi"],
  },
  {
    name: "Ramaiah Institute of Technology (MSRIT)",
    detail: "Mathikere, Bengaluru",
    lngLat: [77.5649, 13.0306],
    keywords: ["msrit", "ramaiah", "college"],
  },
  {
    name: "RV College of Engineering (RVCE)",
    detail: "Mysuru Rd, Bengaluru",
    lngLat: [77.4987, 12.9237],
    keywords: ["rvce", "college"],
  },
  {
    name: "PES University (PESIT)",
    detail: "Outer Ring Rd, Banashankari, Bengaluru",
    lngLat: [77.5345, 12.9345],
    keywords: ["pesit", "pes", "college"],
  },
  {
    name: "Indian Institute of Science (IISc)",
    detail: "CV Raman Rd, Bengaluru",
    lngLat: [77.5671, 13.0219],
    keywords: ["iisc", "college", "university"],
  },
  {
    name: "IIT Bombay",
    detail: "Powai, Mumbai",
    lngLat: [72.9133, 19.1334],
    keywords: ["iitb", "iit", "college"],
  },
  {
    name: "IIT Delhi",
    detail: "Hauz Khas, New Delhi",
    lngLat: [77.1926, 28.5459],
    keywords: ["iitd", "iit", "college"],
  },
  {
    name: "IIT Madras",
    detail: "Sardar Patel Rd, Adyar, Chennai",
    lngLat: [80.2337, 12.9915],
    keywords: ["iitm", "iit", "college"],
  },
  {
    name: "BITS Pilani",
    detail: "Vidya Vihar, Pilani, Rajasthan",
    lngLat: [75.588, 28.3588],
    keywords: ["bits", "college"],
  },

  // Airports
  {
    name: "Kempegowda International Airport (BLR)",
    detail: "Devanahalli, Bengaluru",
    lngLat: [77.7066, 13.1986],
    keywords: ["airport", "blr", "kia", "bengaluru airport", "bangalore airport"],
  },
  {
    name: "Cochin International Airport (COK)",
    detail: "Nedumbassery, Kochi",
    lngLat: [76.4019, 10.152],
    keywords: ["airport", "cok", "kochi airport", "cochin airport"],
  },
  {
    name: "Chhatrapati Shivaji Maharaj International Airport (BOM)",
    detail: "Sahar, Andheri East, Mumbai",
    lngLat: [72.8656, 19.0896],
    keywords: ["airport", "bom", "mumbai airport"],
  },
  {
    name: "Indira Gandhi International Airport (DEL)",
    detail: "Palam, New Delhi",
    lngLat: [77.1003, 28.5562],
    keywords: ["airport", "del", "igi", "delhi airport"],
  },
  {
    name: "Rajiv Gandhi International Airport (HYD)",
    detail: "Shamshabad, Hyderabad",
    lngLat: [78.4294, 17.2403],
    keywords: ["airport", "hyd", "hyderabad airport"],
  },
  {
    name: "Chennai International Airport (MAA)",
    detail: "Meenambakkam, Chennai",
    lngLat: [80.1709, 12.9941],
    keywords: ["airport", "maa", "chennai airport"],
  },
  {
    name: "Jaipur International Airport (JAI)",
    detail: "Sanganer, Jaipur",
    lngLat: [75.8122, 26.8242],
    keywords: ["airport", "jai", "jaipur airport"],
  },
  {
    name: "Pune International Airport (PNQ)",
    detail: "Lohegaon, Pune",
    lngLat: [73.9197, 18.5821],
    keywords: ["airport", "pnq", "pune airport"],
  },
  {
    name: "Manohar International Airport (GOX)",
    detail: "Mopa, North Goa",
    lngLat: [73.8617, 15.7367],
    keywords: ["airport", "gox", "goa airport", "mopa"],
  },

  // Railway Stations
  {
    name: "KSR Bengaluru City Junction (SBC)",
    detail: "Majestic, Bengaluru Railway Station",
    lngLat: [77.5695, 12.9781],
    keywords: ["railway", "station", "railway station", "train", "sbc", "majestic"],
  },
  {
    name: "Yesvantpur Junction (YPR)",
    detail: "Yeshwanthpur, Bengaluru Railway Station",
    lngLat: [77.5515, 13.025],
    keywords: ["railway", "station", "railway station", "ypr"],
  },
  {
    name: "SMVT Bengaluru Railway Terminal",
    detail: "Baiyappanahalli, Bengaluru",
    lngLat: [77.6486, 12.9985],
    keywords: ["railway", "station", "railway station", "smvt"],
  },
  {
    name: "Ernakulam Junction Railway Station (ERS)",
    detail: "Kochi South, Kerala",
    lngLat: [76.2918, 9.9693],
    keywords: ["railway", "station", "railway station", "kochi", "ernakulam"],
  },
  {
    name: "New Delhi Railway Station (NDLS)",
    detail: "Paharganj, New Delhi",
    lngLat: [77.219, 28.6429],
    keywords: ["railway", "station", "railway station", "ndls"],
  },
  {
    name: "Chhatrapati Shivaji Maharaj Terminus (CSMT)",
    detail: "Fort, Mumbai Railway Station",
    lngLat: [72.8347, 18.9398],
    keywords: ["railway", "station", "railway station", "csmt", "vt"],
  },
  {
    name: "Jaipur Junction Railway Station (JP)",
    detail: "Station Rd, Jaipur",
    lngLat: [75.7878, 26.9196],
    keywords: ["railway", "station", "railway station", "jp"],
  },
  {
    name: "MGR Chennai Central (MAS)",
    detail: "Park Town, Chennai Railway Station",
    lngLat: [80.2755, 13.0827],
    keywords: ["railway", "station", "railway station", "mas"],
  },
  {
    name: "Pune Junction Railway Station",
    detail: "Agarkar Nagar, Pune",
    lngLat: [73.8745, 18.5289],
    keywords: ["railway", "station", "railway station"],
  },

  // Malls & Popular City Hubs
  {
    name: "Orion Mall",
    detail: "Brigade Gateway, Rajajinagar, Bengaluru",
    lngLat: [77.5549, 13.011],
    keywords: ["mall", "shopping", "orion"],
  },
  {
    name: "Phoenix Marketcity Mall",
    detail: "Whitefield Main Rd, Mahadevapura, Bengaluru",
    lngLat: [77.6966, 12.9968],
    keywords: ["mall", "shopping", "phoenix"],
  },
  {
    name: "UB City Mall",
    detail: "Vittal Mallya Rd, Bengaluru",
    lngLat: [77.596, 12.9718],
    keywords: ["mall", "ub city", "vittal mallya"],
  },
  {
    name: "Nexus Koramangala (Forum Mall)",
    detail: "Hosur Rd, Koramangala, Bengaluru",
    lngLat: [77.6114, 12.9344],
    keywords: ["mall", "forum", "nexus", "koramangala"],
  },
  {
    name: "Mantri Square Mall",
    detail: "Sampige Rd, Malleshwaram, Bengaluru",
    lngLat: [77.5712, 12.9916],
    keywords: ["mall", "mantri", "malleshwaram"],
  },
  {
    name: "LuLu International Shopping Mall",
    detail: "Edappally, Kochi",
    lngLat: [76.3082, 10.027],
    keywords: ["mall", "lulu", "kochi"],
  },
  {
    name: "Select CITYWALK Mall",
    detail: "Saket District Centre, New Delhi",
    lngLat: [77.219, 28.5287],
    keywords: ["mall", "saket", "delhi"],
  },
  {
    name: "Phoenix Palladium Mall",
    detail: "Lower Parel, Mumbai",
    lngLat: [72.8245, 18.9949],
    keywords: ["mall", "palladium", "mumbai"],
  },
  {
    name: "World Trade Park Mall",
    detail: "JLN Marg, Malviya Nagar, Jaipur",
    lngLat: [75.8047, 26.853],
    keywords: ["mall", "wtp", "jaipur"],
  },
  {
    name: "Electronic City Phase 1",
    detail: "Hosur Rd, Bengaluru",
    lngLat: [77.6701, 12.8452],
    keywords: ["ecity", "electronic city", "tech park"],
  },
  {
    name: "Silk Board Junction",
    detail: "HSR Layout / Outer Ring Rd, Bengaluru",
    lngLat: [77.6228, 12.9177],
    keywords: ["silk board", "hsr"],
  },
  {
    name: "Kempegowda Bus Station (Majestic)",
    detail: "Gandhi Nagar, Bengaluru",
    lngLat: [77.5724, 12.977],
    keywords: ["bus stand", "majestic", "kbs"],
  },
  {
    name: "Lalbagh Botanical Garden",
    detail: "Mavalli, Basavanagudi, Bengaluru",
    lngLat: [77.5848, 12.9507],
    keywords: ["lalbagh", "park"],
  },
  {
    name: "Gateway of India",
    detail: "Apollo Bandar, Colaba, Mumbai",
    lngLat: [72.8347, 18.922],
    keywords: ["landmark", "colaba", "mumbai"],
  },
  {
    name: "India Gate",
    detail: "Kartavya Path, New Delhi",
    lngLat: [77.2295, 28.6129],
    keywords: ["landmark", "delhi"],
  },
];
