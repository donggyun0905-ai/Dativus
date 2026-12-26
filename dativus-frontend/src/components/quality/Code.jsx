import SyntaxHighlighter from 'react-syntax-highlighter';
import { github } from 'react-syntax-highlighter/dist/esm/styles/hljs';

export default function Code({ children, language = 'sql' }) {
  return <div className="mart-code"><SyntaxHighlighter language={language} style={github} customStyle={{ margin: 0, padding: 12, background: '#f7f8fb', overflow: 'visible' }}>{children}</SyntaxHighlighter></div>;
}
