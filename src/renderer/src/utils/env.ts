import { parse } from 'dotenv'

/** Parses `KEY=value` lines (dotenv syntax: comments, quotes, `export` prefixes) into an object. */
export const parseKeyValueString = (text: string): Record<string, string> => parse(text)
