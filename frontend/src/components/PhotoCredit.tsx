import type { Credit } from "../destinationPhotos";

export default function PhotoCredit({ author, license, source }: Credit) {
  return (
    <a className="photo-credit" href={source} target="_blank" rel="noopener noreferrer">
      צילום: <bdi>{author}</bdi>, <bdi>{license}</bdi>
    </a>
  );
}
