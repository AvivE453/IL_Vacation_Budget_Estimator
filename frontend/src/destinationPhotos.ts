// Photos are keyed by airport code: destination ids differ between databases.
// Vite gives each file a hashed name, so browsers can cache it for a year.
const FILES = import.meta.glob<string>("./photos/*.webp", { eager: true, query: "?url", import: "default" });

type Credit = { author: string; license: string; source: string };

// The licenses require naming the photographer, the license and the source next
// to the photo. All are from Wikimedia Commons, resized.
const CREDITS: Record<string, Credit> = {
  AMS: {
    author: "Peter K Burian",
    license: "CC BY-SA 4.0",
    source: "https://commons.wikimedia.org/wiki/File:Amsterdam_Canal_Tour.jpg",
  },
  BUD: {
    author: "Kilyann Le Hen",
    license: "CC BY 4.0",
    source: "https://commons.wikimedia.org/wiki/File:Hungarian_Parliament_Building_from_across_the_Danube,_2025-01-11.jpg",
  },
  FRA: {
    author: "Thomas Wolf (Der Wolf im Wald)",
    license: "CC BY-SA 3.0",
    source: "https://commons.wikimedia.org/wiki/File:Skyline_Frankfurt_2011-01.jpg",
  },
  GYD: {
    author: "Press Service of the President of Azerbaijan",
    license: "CC BY 4.0",
    source: "https://commons.wikimedia.org/wiki/File:Baku_Botanical_Garden_19.jpg",
  },
  IST: {
    author: "Maurice Flesier",
    license: "CC BY-SA 4.0",
    source: "https://commons.wikimedia.org/wiki/File:Colorful_apartment_buildings,_Istanbul,_Turkey.jpg",
  },
  KRK: {
    author: "FotoCavallo",
    license: "CC BY 3.0",
    source: "https://commons.wikimedia.org/wiki/File:Wawel_castle.jpg",
  },
  NAP: {
    author: "Wolfgang Moroder",
    license: "CC BY-SA 3.0",
    source:
      "https://commons.wikimedia.org/wiki/File:Naples_from_the_Castello_Sant_Elmo_with_Abbazia_San_Martino_the_port_and_the_Vesuv.jpg",
  },
  RIX: {
    author: "Diego Delso",
    license: "CC BY-SA 3.0",
    source:
      "https://commons.wikimedia.org/wiki/File:Vistas_desde_la_iglesia_de_San_Pedro,_Riga,_Letonia,_2012-08-07,_DD_12.JPG",
  },
  SOF: {
    author: "Pudelek (Marcin Szala)",
    license: "CC BY-SA 3.0",
    source: "https://commons.wikimedia.org/wiki/File:Alexander_Nevsky_Cathedral,_Sofia_(by_Pudelek).JPG",
  },
  VNO: {
    author: "Diliff",
    license: "CC BY-SA 3.0",
    source: "https://commons.wikimedia.org/wiki/File:Vilnius_Old_Town_Skyline_at_dusk,_Lithuania_-_Diliff.jpg",
  },
};

export function destinationPhoto(iataCode: string): (Credit & { url: string }) | null {
  const url = FILES[`./photos/${iataCode}.webp`];
  const credit = CREDITS[iataCode];
  return url && credit ? { url, ...credit } : null;
}
