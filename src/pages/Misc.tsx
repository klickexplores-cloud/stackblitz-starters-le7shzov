import { Link } from 'react-router-dom';
import { Empty } from '../components/common/ui';

export const NotFound = () => <Empty title="Page not found" text="The page you're looking for doesn't exist." action={<Link className="btn-pill" to="/">Back home</Link>} />;
