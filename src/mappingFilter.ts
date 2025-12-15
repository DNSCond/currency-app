export const toolBox = Object.freeze({
    [Symbol.toStringTag]: 'toolBox',
    removeItem: Symbol('removeItem'),
    sparseHole: Symbol('sparseHole'),
});

export function mappingFilter<Old, New>(array: Old[], callBack: (this: typeof toolBox, element: Old,
    index: number, array: Old[], toolbox: typeof toolBox) => New | (typeof toolBox)[keyof typeof toolBox]) {
    const result: New[] = []; let index = 0, insertionIndex = 0;
    for (const element of array) {
        const object = Reflect.apply(callBack, toolBox, [element, index++, array, toolBox]);
        if (toolBox.removeItem === object) continue;
        if (toolBox.sparseHole === object) {
            insertionIndex++; continue;
        } // @ts-expect-error
        result[insertionIndex++] = object;
        // result.push(object as New);
    } return result;
}
